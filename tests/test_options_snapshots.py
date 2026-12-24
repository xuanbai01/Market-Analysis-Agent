"""The daily IV snapshot run (ADR 0008), with the database and Yahoo faked:
which tickers, when it writes nothing, and how one failure is contained."""
from __future__ import annotations

import asyncio
import threading
import time
import tomllib
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.core import settings as settings_module
from app.services import market_calendar as mc
from app.services import options_snapshots as snaps

SATURDAY = datetime(2026, 11, 14, 17, tzinfo=UTC)  # after Friday 13 Nov's session
FRIDAY = date(2026, 11, 13)
FIRST_RUN = datetime(2026, 11, 13, 22, 17, tzinfo=UTC)  # an early call, 1 h 17 min after the close
NIGHT_RUN = datetime(2026, 11, 14, 0, 47, tzinfo=UTC)  # a later one, 3 h 47 min after


class _Session:
    """Tracks whether a transaction (so a pooled connection) is open, and
    whether a failed statement left it needing a rollback."""

    def __init__(self) -> None:
        self.in_tx = False
        self.needs_rollback = False

    async def rollback(self) -> None:
        self.in_tx = False
        self.needs_rollback = False

    async def commit(self) -> None:
        self.in_tx = False


class _World:
    """The faked store and Yahoo, recording what the run did."""

    def __init__(self, session: _Session) -> None:
        self.session = session
        self.stored: set[str] = set()
        self.tracked: list[str] = []
        self.inserted: list[dict[str, Any]] = []
        self.fetched: list[str] = []
        self.outcomes: dict[str, Any] = {}  # symbol -> status, or an exception (or a list of them)
        self.sleeps: list[float] = []
        self.bad_rows: set[str] = set()
        # The full-chain open interest totals (PR 4).
        self.totals_stored: set[str] = set()
        self.totals_inserted: list[dict[str, Any]] = []
        self.totals_fetched: list[str] = []
        self.totals_outcomes: dict[str, Any] = {}
        # Open interest by strike, from the same read (the walls page).
        self.strikes_stored: set[str] = set()
        self.strikes_inserted: list[dict[str, Any]] = []
        self.no_strikes: set[str] = set()  # reads with no strikes row (no price, nothing after the session)
        self.bad_strikes: set[str] = set()  # strikes inserts Postgres rejects
        self.calls: list[str] = []  # "snapshot:X" and "totals:X", in order
        self.day = FRIDAY  # the session the run should key its rows on

    async def stored_symbols(self, session: _Session, trade_date: date) -> set[str]:
        session.in_tx = True
        assert trade_date == self.day
        return set(self.stored)

    async def tracked_symbols(self, session: _Session, since: datetime) -> list[str]:
        session.in_tx = True
        return list(self.tracked)

    async def insert_snapshot(self, session: _Session, row: dict[str, Any]) -> bool:
        # Like the real store: each write commits on its own, and a failed
        # statement leaves the session unusable until it rolls back.
        assert not session.needs_rollback, "PendingRollbackError"
        session.in_tx = True
        if row["symbol"] in self.bad_rows:
            session.needs_rollback = True
            raise ValueError("Postgres rejected the row")
        written = row["symbol"] not in self.stored
        if written:
            self.inserted.append(row)
            self.stored.add(row["symbol"])
        await session.commit()
        return written

    def snapshot_one(
        self, symbol: str, session_date: date, quoted_at: datetime, rate: float, rate_assumed: bool
    ) -> Any:
        assert session_date == self.day
        assert not self.session.in_tx, "a database connection was held during the Yahoo fetch"
        assert quoted_at == mc.session_close(self.day)
        self.fetched.append(symbol)
        self.calls.append(f"snapshot:{symbol}")
        outcome = self.outcomes.get(symbol, "ok")
        if isinstance(outcome, list):
            outcome = outcome.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        if outcome != "ok":
            return outcome, None
        return "ok", {"symbol": symbol, "trade_date": self.day, "iv30": 0.25}

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)

    async def stored_totals(self, session: _Session, trade_date: date) -> set[str]:
        session.in_tx = True
        assert trade_date == self.day
        return set(self.totals_stored)

    async def insert_totals(self, session: _Session, row: dict[str, Any]) -> bool:
        assert not session.needs_rollback, "PendingRollbackError"
        session.in_tx = True
        written = row["symbol"] not in self.totals_stored
        if written:
            self.totals_inserted.append(row)
            self.totals_stored.add(row["symbol"])
        await session.commit()
        return written

    async def insert_strikes(self, session: _Session, row: dict[str, Any]) -> bool:
        assert not session.needs_rollback, "PendingRollbackError"
        session.in_tx = True
        if row["symbol"] in self.bad_strikes:
            session.needs_rollback = True
            raise ValueError("Postgres rejected the strikes")
        written = row["symbol"] not in self.strikes_stored
        if written:
            self.strikes_inserted.append(row)
            self.strikes_stored.add(row["symbol"])
        await session.commit()
        return written

    def chain_totals_one(self, symbol: str, session_date: date, quoted_at: datetime) -> Any:
        assert session_date == self.day
        assert not self.session.in_tx, "a database connection was held during the full-chain fetch"
        self.totals_fetched.append(symbol)
        self.calls.append(f"totals:{symbol}")
        outcome = self.totals_outcomes.get(symbol, "ok")
        if isinstance(outcome, list):
            outcome = outcome.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        row = {"symbol": symbol, "trade_date": self.day, "call_open_interest": 10, "put_open_interest": 9, "expiries": 24, "listed": 24}
        strikes = None if symbol in self.no_strikes else {"symbol": symbol, "trade_date": self.day, "expiries": {}}
        if outcome == "partial":
            return "partial", snaps.ChainRows({**row, "expiries": 23}, strikes)
        if outcome != "ok":
            return outcome, None
        return "ok", snaps.ChainRows(row, strikes)


class YFRateLimitError(Exception):
    """Named like yfinance's, which is how the run recognises it."""


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> _World:
    session = _Session()
    w = _World(session)
    monkeypatch.setattr(settings_module.settings, "OPTIONS_SNAPSHOT_SYMBOLS", "QQQ,SPY,NVDA")
    monkeypatch.setattr(snaps.store, "stored_symbols", w.stored_symbols)
    monkeypatch.setattr(snaps.store, "tracked_symbols", w.tracked_symbols)
    monkeypatch.setattr(snaps.store, "insert_snapshot", w.insert_snapshot)
    monkeypatch.setattr(snaps, "snapshot_one", w.snapshot_one)
    monkeypatch.setattr(snaps.options_chain, "risk_free_rate", lambda: (0.04, False))
    monkeypatch.setattr(snaps, "_sleep", w.sleep)
    monkeypatch.setattr(settings_module.settings, "OPTIONS_FULL_CHAIN_SYMBOLS", "")
    monkeypatch.setattr(snaps.store, "stored_totals", w.stored_totals)
    monkeypatch.setattr(snaps.store, "insert_totals", w.insert_totals)
    monkeypatch.setattr(snaps.store, "insert_strikes", w.insert_strikes)
    monkeypatch.setattr(snaps, "chain_totals_one", w.chain_totals_one)
    return w


async def _run(world: _World, now: datetime = SATURDAY) -> Any:
    return await snaps.run_snapshots(world.session, now=now)  # type: ignore[arg-type]


def test_configured_symbols_are_cleaned() -> None:
    assert snaps.parse_symbols(" qqq, SPY,,nvda, bad sym, ../x, BRK-B, SPY ") == ["QQQ", "SPY", "NVDA", "BRK-B"]


@pytest.mark.parametrize("field", ["OPTIONS_SNAPSHOT_SYMBOLS", "OPTIONS_FULL_CHAIN_SYMBOLS"])
@pytest.mark.parametrize("entry", ["^VIX", "NVDAAPLMSFT", "BRK B", "1NVDA", "QQQ;SPY", "../x"])
def test_a_ticker_setting_that_isnt_one_stops_the_app_and_names_it(field: str, entry: str) -> None:
    """parse_symbols would drop it without a word, from the run and the
    alarm alike: the ticker would never be snapshotted and nothing would say."""
    with pytest.raises(ValidationError) as caught:
        settings_module.Settings(_env_file=None, **{field: f"QQQ, {entry} ,SPY"})  # type: ignore[arg-type]
    message = str(caught.value)
    assert field in message
    assert repr(entry) in message


@pytest.mark.parametrize(
    "value",
    [
        # A .env line that lost its newline: python-dotenv gives the ticker setting the rest of the line.
        "QQQ,SPY TASTYTRADE_REFRESH_TOKEN=fake-refresh-token-0123456789",
        # An unclosed quote: the value runs on over the following lines.
        "QQQ,SPY\nTASTYTRADE_REFRESH_TOKEN=fake-refresh-token-0123456789\nFOO=bar",
    ],
)
def test_a_ticker_setting_that_swallowed_another_line_names_it_without_its_text(value: str) -> None:
    """The message would otherwise print another setting's secret."""
    with pytest.raises(ValidationError) as caught:
        settings_module.Settings(_env_file=None, OPTIONS_SNAPSHOT_SYMBOLS=value)  # type: ignore[arg-type]
    message = str(caught.value)
    assert "fake-refresh-token" not in message
    assert "TASTYTRADE" not in message
    assert "entry 2" in message
    assert "not shown" in message


@pytest.mark.parametrize("value", ["", "QQQ,SPY,NVDA", " qqq, spy ,nvda ", "QQQ,SPY,", "BRK.B,BF-B"])
def test_ticker_settings_that_are_tickers_start_and_lose_nothing(value: str) -> None:
    configured = settings_module.Settings(
        _env_file=None, OPTIONS_SNAPSHOT_SYMBOLS=value, OPTIONS_FULL_CHAIN_SYMBOLS=value
    )
    assert configured.OPTIONS_SNAPSHOT_SYMBOLS == value
    # Every entry the settings accept is one the run keeps.
    assert len(snaps.parse_symbols(value)) == len([part for part in value.split(",") if part.strip()])


def test_the_deployed_ticker_settings_pass_the_start_up_check() -> None:
    """A typo in fly.toml fails here, in CI, instead of stopping the
    deployed app: Fly updates its one machine in place."""
    env = tomllib.loads((Path(__file__).parents[1] / "fly.toml").read_text(encoding="utf-8"))["env"]
    fields = ("OPTIONS_SNAPSHOT_SYMBOLS", "OPTIONS_FULL_CHAIN_SYMBOLS")
    assert all(env.get(field) for field in fields)
    settings_module.Settings(_env_file=None, **{field: env[field] for field in fields})  # type: ignore[arg-type]


async def test_targets_are_the_configured_then_the_tracked_capped(world: _World) -> None:
    world.tracked = ["AAPL", "SPY", "KO"]
    assert await snaps.targets(world.session, SATURDAY) == ["QQQ", "SPY", "NVDA", "AAPL", "KO"]  # type: ignore[arg-type]
    world.tracked = [f"T{i}" for i in range(40)]
    assert len(await snaps.targets(world.session, SATURDAY)) == snaps.MAX_TARGETS  # type: ignore[arg-type]


async def test_writes_one_row_per_ticker_for_the_last_session(world: _World) -> None:
    result = await _run(world)
    assert result.status == "ok"
    assert result.session_date == FRIDAY
    assert result.written == ["QQQ", "SPY", "NVDA"]
    assert [r["symbol"] for r in world.inserted] == ["QQQ", "SPY", "NVDA"]


async def test_refuses_while_the_market_is_open(world: _World) -> None:
    result = await _run(world, datetime(2026, 11, 16, 16, tzinfo=UTC))  # Monday 11:00 ET
    assert result.status == "market_open"
    assert world.fetched == []


async def test_a_closure_keys_nothing_on_the_day_without_a_market(world: _World) -> None:
    """On 9 Jan 2025 (a national day of mourning) the evening's call finds
    Wednesday's quotes still standing: they stay Wednesday's."""
    world.day = date(2025, 1, 8)
    result = await _run(world, datetime(2025, 1, 9, 22, tzinfo=UTC))
    assert result.session_date == date(2025, 1, 8)
    assert result.written == ["QQQ", "SPY", "NVDA"]
    assert {r["trade_date"] for r in world.inserted} == {date(2025, 1, 8)}


async def test_a_session_already_stored_fetches_nothing(world: _World) -> None:
    """A weekend or holiday run, or the night's retry after a good run."""
    world.stored = {"QQQ", "SPY", "NVDA"}
    result = await _run(world)
    assert result.status == "no_new_session"
    assert result.skipped == ["QQQ", "SPY", "NVDA"]
    assert world.fetched == []


async def test_the_retry_run_fills_only_the_gaps(world: _World) -> None:
    world.stored = {"QQQ"}
    result = await _run(world)
    assert result.written == ["SPY", "NVDA"]
    assert result.skipped == ["QQQ"]
    assert world.fetched == ["SPY", "NVDA"]


async def test_tickers_without_options_or_quotes_are_named(world: _World) -> None:
    world.outcomes = {"SPY": "no_options", "NVDA": "no_usable_quotes"}
    result = await _run(world)
    assert result.written == ["QQQ"]
    assert result.no_options == ["SPY"]
    assert result.no_usable_quotes == ["NVDA"]


async def test_one_failure_does_not_stop_the_others(world: _World) -> None:
    world.outcomes = {"SPY": KeyError("regularMarketPrice")}
    result = await _run(world)
    assert result.written == ["QQQ", "NVDA"]
    assert [(f.symbol, f.reason) for f in result.failed] == [("SPY", "KeyError")]
    assert result.status == "ok"


async def test_a_rate_limit_pauses_once_then_defers_the_rest(world: _World) -> None:
    world.outcomes = {"SPY": [YFRateLimitError(), "ok"], "NVDA": YFRateLimitError()}
    world.tracked = ["AAPL"]
    result = await _run(world)
    assert world.sleeps == [snaps.RATE_LIMIT_PAUSE_SECONDS]
    assert result.written == ["QQQ", "SPY"]
    assert result.deferred == ["NVDA", "AAPL"]


async def test_the_run_stops_at_its_time_budget(world: _World, monkeypatch: pytest.MonkeyPatch) -> None:
    ticks = iter([0.0, 1.0, snaps.TIME_BUDGET_SECONDS + 1, snaps.TIME_BUDGET_SECONDS + 2])
    monkeypatch.setattr(snaps, "_clock", lambda: next(ticks))
    result = await _run(world)
    assert result.written == ["QQQ"]
    assert result.deferred == ["SPY", "NVDA"]


async def test_a_second_run_at_the_same_time_is_refused(world: _World) -> None:
    async with snaps._run_lock:
        with pytest.raises(snaps.SnapshotRunning):
            await _run(world)


async def test_the_run_reads_the_rate_once(world: _World, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []

    def rate() -> tuple[float, bool]:
        calls.append(1)
        return 0.041, True

    monkeypatch.setattr(snaps.options_chain, "risk_free_rate", rate)
    await _run(world)
    assert calls == [1]


def test_rate_limit_errors_are_recognised_by_name() -> None:
    assert snaps.is_rate_limit(YFRateLimitError())
    assert not snaps.is_rate_limit(RuntimeError("Too Many Requests"))


async def test_the_run_never_blocks_the_event_loop(world: _World, monkeypatch: pytest.MonkeyPatch) -> None:
    """The fetch runs on the options thread, so the loop keeps serving
    while it's in progress. (DeepSeek on PR 109: the first version of this
    test passed with the fetch called inline.)"""
    fetching = threading.Event()
    seen_mid_fetch: list[bool] = []
    real = world.snapshot_one

    def slow(*args: Any) -> Any:
        fetching.set()
        time.sleep(0.05)
        fetching.clear()
        return real(*args)

    monkeypatch.setattr(snaps, "snapshot_one", slow)
    done = asyncio.Event()

    async def heartbeat() -> None:
        while not done.is_set():
            seen_mid_fetch.append(fetching.is_set())
            await asyncio.sleep(0.005)

    async def run() -> None:
        await _run(world)
        done.set()

    await asyncio.gather(run(), heartbeat())
    assert any(seen_mid_fetch), "the event loop never ran while a fetch was in progress"


def test_a_ticker_is_keyed_on_the_session_not_its_last_print(monkeypatch: pytest.MonkeyPatch) -> None:
    """DeepSeek on PR 109: a thin name whose last underlying print was
    Thursday would be keyed on Thursday on a Friday run, collide, and
    leave Friday unwritten. The row takes the session's date; the print's
    own date goes into the detail."""
    from app.services import options_metrics as om
    from app.services.options_chain import ChainFetch

    thursday = datetime(2026, 11, 12, 21, tzinfo=UTC)
    fetched = ChainFetch(
        symbol="THIN", spot=10.0, market_time=int(thursday.timestamp()), dividend_yield=0.0,
        expiries=(), chains={}, closes=(),
    )
    canned = om.SnapshotMetrics(
        status="ok", iv30=0.4, iv30_extrapolated=False, iv90=None, iv90_extrapolated=False, skew25=None,
        rv20=None, rv60=None, call_open_interest=0, put_open_interest=0, call_volume=0, put_volume=0,
        detail={"method_version": 1, "expiries": []},
    )
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a: fetched)
    monkeypatch.setattr(snaps.om, "snapshot_metrics", lambda *_a, **_k: canned)

    status, row = snaps.snapshot_one("THIN", FRIDAY, mc.session_close(FRIDAY), 0.04, False)

    assert status == "ok" and row is not None
    assert row["trade_date"] == FRIDAY
    assert row["detail"]["underlying_date"] == "2026-11-12"


def _stock_fetch(quote_type: str) -> Any:
    from app.services.options_chain import ChainFetch

    return ChainFetch(
        symbol="ACME", spot=50.0, market_time=0, dividend_yield=0.0, expiries=(), chains={}, closes=(),
        quote_type=quote_type,
    )


def _canned() -> Any:
    return snaps.om.SnapshotMetrics(
        status="ok", iv30=0.4, iv30_extrapolated=False, iv90=None, iv90_extrapolated=False, skew25=None,
        rv20=None, rv60=None, call_open_interest=0, put_open_interest=0, call_volume=0, put_volume=0,
        detail={"method_version": 1, "expiries": []},
    )


def test_the_next_report_date_is_the_one_the_page_shows(monkeypatch: pytest.MonkeyPatch) -> None:
    """The stored date comes from earnings_calendar's shared rule, as the page's
    does. It was the calendar's first upcoming date, which Yahoo can leave on a
    report already made."""
    from app.services.earnings_calendar import Announcement, Schedule

    report = Announcement(datetime(2026, 12, 3, 16, 5, tzinfo=mc.ET), "after", False)
    asked: list[str] = []

    def schedule(symbol: str) -> Schedule:
        asked.append(symbol)
        return Schedule(next=report, past=())

    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: _stock_fetch("EQUITY"))
    monkeypatch.setattr(snaps.om, "snapshot_metrics", lambda *_a, **_k: _canned())
    monkeypatch.setattr(snaps.earnings_calendar, "fetch_schedule", schedule)

    status, row = snaps.snapshot_one("ACME", FRIDAY, mc.session_close(FRIDAY), 0.04, False)

    assert status == "ok" and row is not None
    assert row["next_earnings"] == date(2026, 12, 3)
    assert asked == ["ACME"]


@pytest.mark.parametrize(("quote_type", "found"), [("ETF", None), ("EQUITY", "nothing scheduled")])
def test_no_report_date_for_a_fund_or_a_stock_with_none_scheduled(
    monkeypatch: pytest.MonkeyPatch, quote_type: str, found: str | None
) -> None:
    """A fund has no earnings and its schedule isn't asked for (Yahoo answers
    a fund's calendar with a 404); a stock with nothing scheduled stores none."""
    from app.services.earnings_calendar import Schedule

    asked: list[str] = []

    def schedule(symbol: str) -> Schedule:
        asked.append(symbol)
        return Schedule(next=None, past=())

    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: _stock_fetch(quote_type))
    monkeypatch.setattr(snaps.om, "snapshot_metrics", lambda *_a, **_k: _canned())
    monkeypatch.setattr(snaps.earnings_calendar, "fetch_schedule", schedule)

    status, row = snaps.snapshot_one("ACME", FRIDAY, mc.session_close(FRIDAY), 0.04, False)

    assert status == "ok" and row is not None and row["next_earnings"] is None
    assert asked == ([] if found is None else ["ACME"])


async def test_a_failed_insert_does_not_lose_the_rest_of_the_day(world: _World) -> None:
    """DeepSeek on PR 109: a failed statement left the session needing a
    rollback, and every later ticker's insert failed with it."""
    world.bad_rows = {"SPY"}
    result = await _run(world)
    assert result.written == ["QQQ", "NVDA"]
    assert [(f.symbol, f.reason) for f in result.failed] == [("SPY", "ValueError")]


def test_a_fetch_with_no_spot_at_all_stores_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    """DeepSeek on PR 109: no regularMarketPrice stored a $0 spot forever.
    fetch_chain now falls back to the last close itself
    (test_options_chain); with no close either, nothing is stored."""
    from app.services import options_metrics as om
    from app.services.options_chain import ChainFetch

    fetched = ChainFetch(
        symbol="NEW", spot=0.0, market_time=0, dividend_yield=0.0, expiries=(), chains={}, closes=(),
    )
    canned = om.SnapshotMetrics(
        status="ok", iv30=0.4, iv30_extrapolated=False, iv90=None, iv90_extrapolated=False, skew25=None,
        rv20=None, rv60=None, call_open_interest=0, put_open_interest=0, call_volume=0, put_volume=0,
        detail={"method_version": 1, "expiries": []},
    )
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a: fetched)
    monkeypatch.setattr(snaps.om, "snapshot_metrics", lambda *_a, **_k: canned)

    status, row = snaps.snapshot_one("NEW", FRIDAY, mc.session_close(FRIDAY), 0.04, False)

    assert (status, row) == ("no_usable_quotes", None)


async def test_missing_names_the_configured_tickers_without_a_row(world: _World) -> None:
    """The cron fails on these: a configured ticker with no row for the
    session is a day lost (or a ticker that should not be configured)."""
    world.outcomes = {"SPY": "no_usable_quotes", "NVDA": KeyError("x")}
    world.tracked = ["THIN"]
    world.outcomes["THIN"] = "no_options"
    result = await _run(world)
    assert result.missing == ["SPY", "NVDA"]


async def test_the_nights_retry_is_not_failed_by_a_tracked_ticker_it_cannot_write(world: _World) -> None:
    """DeepSeek on PR 109: judged on what was left to write, the retry
    failed every night once a tracked name had no usable quotes."""
    world.stored = {"QQQ", "SPY", "NVDA"}
    world.tracked = ["THIN"]
    world.outcomes = {"THIN": "no_usable_quotes"}
    result = await _run(world)
    assert result.no_usable_quotes == ["THIN"]
    assert result.missing == []


async def test_nothing_missing_when_every_configured_ticker_is_stored(world: _World) -> None:
    result = await _run(world)
    assert result.missing == []


async def test_a_delisted_ticker_is_named_not_found(world: _World) -> None:
    """DeepSeek on PR 110: fetch_chain raises SymbolNotFound now."""
    from app.services.options_chain import SymbolNotFound

    world.outcomes = {"SPY": SymbolNotFound("SPY")}
    result = await _run(world)
    assert [(f.symbol, f.reason) for f in result.failed] == [("SPY", "not_found")]
    assert result.written == ["QQQ", "NVDA"]


# --- Full-chain open interest totals (PR 4) ---------------------------------


@pytest.fixture
def full_chain(world: _World, monkeypatch: pytest.MonkeyPatch) -> _World:
    monkeypatch.setattr(settings_module.settings, "OPTIONS_FULL_CHAIN_SYMBOLS", "SPY,NVDA")
    return world


async def test_totals_follow_every_snapshot_for_the_configured_tickers(full_chain: _World) -> None:
    run = await _run(full_chain)
    assert run.status == "ok"
    assert run.written == ["QQQ", "SPY", "NVDA"]
    assert run.totals_written == ["SPY", "NVDA"]
    assert [r["symbol"] for r in full_chain.totals_inserted] == ["SPY", "NVDA"]
    # The same read stores each ticker's open interest by strike.
    assert [r["symbol"] for r in full_chain.strikes_inserted] == ["SPY", "NVDA"]
    # The snapshots never wait on the slower full-chain reads.
    assert full_chain.calls == ["snapshot:QQQ", "snapshot:SPY", "snapshot:NVDA", "totals:SPY", "totals:NVDA"]


async def test_stored_totals_are_not_read_again(full_chain: _World) -> None:
    full_chain.totals_stored = {"SPY"}
    run = await _run(full_chain)
    assert run.totals_skipped == ["SPY"]
    assert full_chain.totals_fetched == ["NVDA"]


async def test_the_strikes_go_in_first_so_a_failed_insert_is_read_again(full_chain: _World) -> None:
    """A ticker is done once its totals are stored, so they go in last: a
    strikes insert that fails leaves the totals unwritten too, and the next
    call reads the ticker again (#186's security review: a rule that re-read
    until both were in looped on a read that could never give strikes)."""
    full_chain.bad_strikes = {"SPY"}
    first = await _run(full_chain)
    assert [(f.symbol, f.reason) for f in first.failed] == [("SPY", "totals: ValueError")]
    assert [r["symbol"] for r in full_chain.totals_inserted] == ["NVDA"]
    full_chain.bad_strikes = set()
    second = await _run(full_chain)
    assert second.totals_written == ["SPY"]
    assert [r["symbol"] for r in full_chain.strikes_inserted] == ["NVDA", "SPY"]


async def test_a_read_without_strikes_waits_for_the_night_run_then_is_done(full_chain: _World) -> None:
    """No price, or nothing after the session: no strikes row. Like a short
    read it waits for the night call, which stores the totals alone; after
    that the ticker isn't read again that session."""
    full_chain.no_strikes = {"SPY"}
    first = await _run(full_chain, FIRST_RUN)
    assert first.totals_deferred == ["SPY"] and first.totals_written == ["NVDA"]
    assert [r["symbol"] for r in full_chain.totals_inserted] == ["NVDA"]
    night = await _run(full_chain, NIGHT_RUN)
    assert night.totals_written == ["SPY"]
    assert [r["symbol"] for r in full_chain.totals_inserted] == ["NVDA", "SPY"]
    assert [r["symbol"] for r in full_chain.strikes_inserted] == ["NVDA"]
    later = await _run(full_chain, NIGHT_RUN)
    assert later.status == "no_new_session"
    assert full_chain.totals_fetched == ["SPY", "NVDA", "SPY"]


async def test_a_session_with_everything_stored_is_no_new_session(full_chain: _World) -> None:
    full_chain.stored = {"QQQ", "SPY", "NVDA"}
    full_chain.totals_stored = {"SPY", "NVDA"}
    run = await _run(full_chain)
    assert run.status == "no_new_session"
    assert full_chain.fetched == [] and full_chain.totals_fetched == []


async def test_the_retry_run_fills_totals_the_first_run_missed(full_chain: _World) -> None:
    full_chain.stored = {"QQQ", "SPY", "NVDA"}
    full_chain.totals_stored = {"SPY"}
    run = await _run(full_chain)
    assert run.status == "ok"
    assert full_chain.fetched == []
    assert run.totals_written == ["NVDA"]


async def test_a_totals_failure_is_named_and_the_snapshots_stand(full_chain: _World) -> None:
    full_chain.totals_outcomes["SPY"] = RuntimeError("Yahoo answered nonsense")
    run = await _run(full_chain)
    assert run.written == ["QQQ", "SPY", "NVDA"]
    assert run.totals_written == ["NVDA"]
    assert [(f.symbol, f.reason) for f in run.failed] == [("SPY", "totals: RuntimeError")]
    assert run.missing == []


async def test_totals_share_the_runs_throttle_pause(full_chain: _World) -> None:
    full_chain.totals_outcomes["SPY"] = [YFRateLimitError(), YFRateLimitError()]
    run = await _run(full_chain)
    assert full_chain.sleeps == [snaps.RATE_LIMIT_PAUSE_SECONDS]
    assert run.totals_deferred == ["SPY", "NVDA"]


async def test_totals_wait_for_the_retry_when_the_budget_is_spent(
    full_chain: _World, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Three snapshot checks fit; by the first totals check the budget is gone.
    ticks = iter([0.0, 1.0, 2.0, 3.0, snaps.TIME_BUDGET_SECONDS + 1, snaps.TIME_BUDGET_SECONDS + 2, snaps.TIME_BUDGET_SECONDS + 3])
    monkeypatch.setattr(snaps, "_clock", lambda: next(ticks))
    run = await _run(full_chain)
    assert run.written == ["QQQ", "SPY", "NVDA"]
    assert run.totals_deferred == ["SPY", "NVDA"]
    assert full_chain.totals_fetched == []


async def test_no_full_chain_tickers_means_no_totals(world: _World) -> None:
    run = await _run(world)
    assert run.totals_written == [] and world.totals_fetched == []


def test_chain_totals_sum_every_expiry_listed(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.options_chain import ChainFetch, ExpiryQuotes, Quote

    listed = (date(2026, 11, 16), date(2026, 11, 20), date(2027, 1, 15))
    asked: list[list[date]] = []

    def quotes(oi: int, vol: int) -> tuple[Quote, ...]:
        return (Quote(100.0, 1.0, 1.1, vol, oi, True), Quote(105.0, 0.5, 0.6, vol, oi, False))

    def fetch(symbol: str, pick: Any, **kwargs: Any) -> ChainFetch:
        chosen = list(pick(listed, {}))
        asked.append(chosen)
        chains = {d: ExpiryQuotes(d, quotes(10 * (i + 1), 1), quotes(5 * (i + 1), 2)) for i, d in enumerate(chosen)}
        return ChainFetch(symbol=symbol, spot=100.0, market_time=0, dividend_yield=0.0, expiries=listed, chains=chains, closes=())

    monkeypatch.setattr(snaps.options_chain, "fetch_chain", fetch)
    status, rows = snaps.chain_totals_one("SPY", FRIDAY, mc.session_close(FRIDAY))
    assert asked == [list(listed)]
    assert status == "ok" and rows is not None
    row = rows.totals
    # Two contracts a side in each expiry read, adjusted ones counted too.
    assert (row["call_open_interest"], row["put_open_interest"]) == (2 * (10 + 20 + 30), 2 * (5 + 10 + 15))
    assert (row["call_volume"], row["put_volume"]) == (6, 12)
    assert (row["expiries"], row["listed"]) == (3, 3)
    assert row["trade_date"] == FRIDAY


def _quote(strike: float, oi: int) -> Any:
    from app.services.options_chain import Quote

    return Quote(strike, 1.0, 1.1, 1, oi, True)


def test_the_strikes_row_keeps_each_expirys_open_interest_near_the_price(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import options_positioning
    from app.services.options_chain import ChainFetch, ExpiryQuotes

    after = date(2026, 11, 20)
    # Calls: 50 is outside the 30% band, 110 has nothing open. Puts: 140
    # has nothing open, 200 is outside the band. Only 100 and 125 stay.
    chain = ExpiryQuotes(
        after,
        (_quote(50.0, 1000), _quote(100.0, 10), _quote(110.0, 0), _quote(125.0, 4)),
        (_quote(100.0, 5), _quote(125.0, 0), _quote(140.0, 0), _quote(200.0, 3)),
    )
    # Yahoo can still list the session's own expiry, closed by evening.
    closed = ExpiryQuotes(FRIDAY, (_quote(100.0, 7),), (_quote(100.0, 7),))
    fetched = ChainFetch(
        symbol="SPY", spot=100.0, market_time=0, dividend_yield=0.0,
        expiries=(FRIDAY, after), chains={FRIDAY: closed, after: chain}, closes=(),
    )
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: fetched)
    quoted_at = mc.session_close(FRIDAY)
    status, rows = snaps.chain_totals_one("SPY", FRIDAY, quoted_at)
    assert status == "ok" and rows is not None and rows.strikes is not None
    strikes = rows.strikes
    assert (strikes["symbol"], strikes["trade_date"], strikes["as_of"], strikes["spot"], strikes["band"]) == (
        "SPY", FRIDAY, quoted_at, 100.0, snaps.STRIKE_BAND
    )
    assert strikes["expiries"] == {
        "2026-11-20": {
            "call_open_interest": 1014,
            "put_open_interest": 8,
            # From the whole chain, so it matches what a full read says.
            "max_pain": options_positioning.max_pain(chain),
            "strikes": [100.0, 125.0],
            "calls": [10, 4],
            "puts": [5, 0],
        }
    }
    # The totals still count every expiry listed, the closed one included.
    assert rows.totals["call_open_interest"] == 1014 + 7


def test_a_read_with_nothing_after_the_session_has_no_strikes_row(monkeypatch: pytest.MonkeyPatch) -> None:
    """An empty strikes row would be served as a session with no expiries
    (#186's AI review, 1)."""
    from app.services.options_chain import ChainFetch, ExpiryQuotes

    closed = ExpiryQuotes(FRIDAY, (_quote(100.0, 7),), (_quote(100.0, 7),))
    fetched = ChainFetch(
        symbol="SPY", spot=100.0, market_time=0, dividend_yield=0.0, expiries=(FRIDAY,), chains={FRIDAY: closed}, closes=(),
    )
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: fetched)
    status, rows = snaps.chain_totals_one("SPY", FRIDAY, mc.session_close(FRIDAY))
    assert status == "ok" and rows is not None
    assert rows.strikes is None and rows.totals["call_open_interest"] == 7


def test_a_read_with_no_price_has_no_strikes_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.options_chain import ChainFetch, ExpiryQuotes

    after = date(2026, 11, 20)
    fetched = ChainFetch(
        symbol="SPY", spot=0.0, market_time=0, dividend_yield=0.0, expiries=(after,),
        chains={after: ExpiryQuotes(after, (_quote(100.0, 1),), (_quote(100.0, 1),))}, closes=(),
    )
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: fetched)
    status, rows = snaps.chain_totals_one("SPY", FRIDAY, mc.session_close(FRIDAY))
    assert status == "ok" and rows is not None
    assert rows.strikes is None and rows.totals["call_open_interest"] == 1


def test_chain_totals_of_a_ticker_without_options(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: None)
    assert snaps.chain_totals_one("BRK-A", FRIDAY, mc.session_close(FRIDAY)) == ("no_options", None)


async def test_a_short_read_waits_for_the_night_run(full_chain: _World) -> None:
    """#123 review: a row is never updated, so the first run leaves a read
    with an expiry missing to the night's run rather than store it short."""
    full_chain.totals_outcomes["SPY"] = "partial"
    run = await _run(full_chain, FIRST_RUN)
    assert run.totals_written == ["NVDA"]
    assert run.totals_deferred == ["SPY"]
    assert [r["symbol"] for r in full_chain.totals_inserted] == ["NVDA"]
    assert [r["symbol"] for r in full_chain.strikes_inserted] == ["NVDA"]


async def test_the_night_run_keeps_a_short_read_with_its_count(full_chain: _World) -> None:
    """#124 review: a ticker Yahoo always reads short would otherwise never
    get a row. The row says how many expiries were read, and the page says so."""
    full_chain.totals_outcomes["SPY"] = "partial"
    run = await _run(full_chain, NIGHT_RUN)
    assert run.totals_written == ["SPY", "NVDA"] and run.totals_deferred == []
    spy = next(r for r in full_chain.totals_inserted if r["symbol"] == "SPY")
    assert (spy["expiries"], spy["listed"]) == (23, 24)


async def test_a_chain_listed_but_not_read_waits_then_is_named(full_chain: _World) -> None:
    full_chain.totals_outcomes["SPY"] = "unread"
    first = await _run(full_chain, FIRST_RUN)
    assert first.totals_deferred == ["SPY"] and first.failed == []
    full_chain.totals_outcomes["SPY"] = "unread"
    night = await _run(full_chain, NIGHT_RUN)
    assert [(f.symbol, f.reason) for f in night.failed] == [("SPY", "totals: unread")]
    assert all(r["symbol"] != "SPY" for r in full_chain.totals_inserted)


async def test_a_short_read_stays_deferred_when_the_throttle_stops_the_rest(full_chain: _World) -> None:
    full_chain.totals_outcomes["SPY"] = "partial"
    full_chain.totals_outcomes["NVDA"] = [YFRateLimitError(), YFRateLimitError()]
    run = await _run(full_chain, FIRST_RUN)
    assert run.totals_deferred == ["SPY", "NVDA"]


async def test_a_full_chain_ticker_without_options_is_named(full_chain: _World) -> None:
    full_chain.totals_outcomes["NVDA"] = "no_options"
    run = await _run(full_chain)
    assert [(f.symbol, f.reason) for f in run.failed] == [("NVDA", "totals: no_options")]


def _fetched(expiries: dict[date, tuple[int, int]], listed: tuple[date, ...]) -> Any:
    """A chain read: each expiry's (call rows, put rows), one contract of open interest 10 a row."""
    from app.services.options_chain import ChainFetch, ExpiryQuotes, Quote

    def side(n: int) -> tuple[Quote, ...]:
        return tuple(Quote(100.0 + k, 1.0, 1.1, 1, 10, True) for k in range(n))

    chains = {d: ExpiryQuotes(d, side(c), side(p)) for d, (c, p) in expiries.items()}
    return ChainFetch(symbol="SPY", spot=100.0, market_time=0, dividend_yield=0.0, expiries=listed, chains=chains, closes=())


LISTED = (date(2026, 11, 16), date(2026, 11, 20))


@pytest.mark.parametrize(
    ("read", "why"),
    [
        ({LISTED[0]: (1, 1)}, "an expiry Yahoo dropped"),
        ({LISTED[0]: (1, 1), LISTED[1]: (0, 1)}, "an expiry with its calls empty"),
    ],
)
def test_a_chain_read_short_an_expiry_is_partial_and_counts_only_whole_ones(
    monkeypatch: pytest.MonkeyPatch, read: dict[date, tuple[int, int]], why: str
) -> None:
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: _fetched(read, LISTED))
    status, rows = snaps.chain_totals_one("SPY", FRIDAY, mc.session_close(FRIDAY))
    assert status == "partial", why
    assert rows is not None
    row = rows.totals
    assert (row["expiries"], row["listed"], row["call_open_interest"], row["put_open_interest"]) == (1, 2, 10, 10)
    # The strikes come from the same whole expiries only.
    assert list(rows.strikes["expiries"]) == [LISTED[0].isoformat()]


def test_a_chain_listed_with_nothing_read_is_unread(monkeypatch: pytest.MonkeyPatch) -> None:
    """Not "no options": Yahoo listed expiries, so it's a failed read the night run tries again."""
    monkeypatch.setattr(snaps.options_chain, "fetch_chain", lambda *_a, **_k: _fetched({}, LISTED))
    assert snaps.chain_totals_one("SPY", FRIDAY, mc.session_close(FRIDAY)) == ("unread", None)


# --- Coverage: the cron's alarm (ADR 0008, amended 2026-12) -------------------

THURSDAY = date(2026, 11, 12)


@pytest.mark.parametrize(
    ("now", "expected"),
    [
        # Friday's own evening: its triggers are still to run, so it doesn't count yet.
        (FIRST_RUN, [THURSDAY, date(2026, 11, 11)]),
        (datetime(2026, 11, 14, 4, 59, tzinfo=UTC), [THURSDAY, date(2026, 11, 11)]),  # 23:59 New York
        # From the midnight after it (New York), Friday counts.
        (datetime(2026, 11, 14, 5, 0, tzinfo=UTC), [FRIDAY, THURSDAY]),
        (datetime(2026, 11, 16, 16, tzinfo=UTC), [FRIDAY, THURSDAY]),  # during Monday's session
        # The day after Thanksgiving: Thursday 26 Nov was a holiday.
        (datetime(2026, 11, 27, 15, tzinfo=UTC), [date(2026, 11, 25), date(2026, 11, 24)]),
        # ... a half day: closed at 13:00, but its evening runs to midnight all the same.
        (datetime(2026, 11, 27, 19, tzinfo=UTC), [date(2026, 11, 25), date(2026, 11, 24)]),
        (datetime(2026, 11, 28, 5, 0, tzinfo=UTC), [date(2026, 11, 27), date(2026, 11, 25)]),
        # Summer: midnight New York is 04:00 UTC. Friday 3 July is Independence Day, observed.
        (datetime(2026, 7, 8, 3, 59, tzinfo=UTC), [date(2026, 7, 6), date(2026, 7, 2)]),
        (datetime(2026, 7, 8, 4, 0, tzinfo=UTC), [date(2026, 7, 7), date(2026, 7, 6)]),
        # Thursday 9 Jan 2025, a national day of mourning: no market, so no session to lose.
        (datetime(2025, 1, 10, 6, 0, tzinfo=UTC), [date(2025, 1, 8), date(2025, 1, 7)]),
    ],
)
def test_a_session_counts_from_the_midnight_after_it(now: datetime, expected: list[date]) -> None:
    assert snaps.due_sessions(now, 2) == expected


def test_due_sessions_go_back_as_far_as_asked() -> None:
    assert snaps.due_sessions(SATURDAY, 5) == [
        FRIDAY, THURSDAY, date(2026, 11, 11), date(2026, 11, 10), date(2026, 11, 9),
    ]


async def test_coverage_names_the_configured_tickers_missing_from_each_session(
    world: _World, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[list[date]] = []

    async def stored_by_session(_session: Any, days: list[date]) -> dict[date, set[str]]:
        asked.append(days)
        return {FRIDAY: {"QQQ", "SPY", "NVDA", "KO"}, THURSDAY: {"QQQ"}}

    monkeypatch.setattr(snaps.store, "stored_by_session", stored_by_session)
    monkeypatch.setattr(snaps.store, "first_sessions", _first_sessions({s: date(2026, 11, 2) for s in ("QQQ", "SPY", "NVDA")}))

    result = await snaps.coverage(world.session, 3, now=SATURDAY)  # type: ignore[arg-type]

    assert asked == [[FRIDAY, THURSDAY, date(2026, 11, 11)]]
    assert result.configured == ["QQQ", "SPY", "NVDA"]
    assert [(s.session_date, s.stored, s.missing) for s in result.sessions] == [
        (FRIDAY, 4, []),
        (THURSDAY, 1, ["SPY", "NVDA"]),
        (date(2026, 11, 11), 0, ["QQQ", "SPY", "NVDA"]),
    ]


def _first_sessions(first: dict[str, date]) -> Any:
    async def first_sessions(_session: Any, symbols: list[str]) -> dict[str, date]:
        return {s: d for s, d in first.items() if s in symbols}

    return first_sessions


async def test_coverage_judges_a_ticker_from_its_first_stored_session(
    world: _World, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A ticker added to the list (IWM, 2026-12-23) has no rows for the
    sessions before it: those aren't days lost, and the alarm would fail
    for three runs. One never stored at all (a typo, or a run that keeps
    failing) is still missing from every session."""
    async def stored_by_session(_session: Any, days: list[date]) -> dict[date, set[str]]:
        return {FRIDAY: {"QQQ", "IWM"}, THURSDAY: {"QQQ"}, date(2026, 11, 11): {"QQQ"}}

    monkeypatch.setattr(settings_module.settings, "OPTIONS_SNAPSHOT_SYMBOLS", "QQQ,IWM,XYZQ")
    monkeypatch.setattr(snaps.store, "stored_by_session", stored_by_session)
    monkeypatch.setattr(snaps.store, "first_sessions", _first_sessions({"QQQ": date(2026, 11, 2), "IWM": FRIDAY}))

    result = await snaps.coverage(world.session, 3, now=SATURDAY)  # type: ignore[arg-type]

    assert [(s.session_date, s.missing) for s in result.sessions] == [
        (FRIDAY, ["XYZQ"]),
        (THURSDAY, ["XYZQ"]),
        (date(2026, 11, 11), ["XYZQ"]),
    ]


async def test_coverage_still_names_a_gap_after_a_ticker_s_first_session(
    world: _World, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def stored_by_session(_session: Any, days: list[date]) -> dict[date, set[str]]:
        return {FRIDAY: {"IWM"}, date(2026, 11, 11): {"IWM"}}

    monkeypatch.setattr(settings_module.settings, "OPTIONS_SNAPSHOT_SYMBOLS", "IWM")
    monkeypatch.setattr(snaps.store, "stored_by_session", stored_by_session)
    monkeypatch.setattr(snaps.store, "first_sessions", _first_sessions({"IWM": date(2026, 11, 11)}))

    result = await snaps.coverage(world.session, 3, now=SATURDAY)  # type: ignore[arg-type]

    assert [(s.session_date, s.missing) for s in result.sessions] == [
        (FRIDAY, []),
        (THURSDAY, ["IWM"]),
        (date(2026, 11, 11), []),
    ]
