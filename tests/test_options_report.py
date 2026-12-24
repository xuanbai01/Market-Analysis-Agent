"""The options page's service (ADR 0008): the real build, with Yahoo, the
earnings schedule and the store faked."""
from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from app.services import options_report as orp
from app.services.earnings_calendar import Schedule
from app.services.options_chain import ChainFetch, SymbolNotFound
from tests.test_options_metrics import DIVIDEND, EXP_20, EXP_48, QUOTED_AT, SPOT, _chain, _flat

NOW = datetime(2026, 11, 14, 17, tzinfo=UTC)  # Saturday: quotes are Friday's close
EXP_FAR = date(2027, 6, 18)
CLOSES = tuple((date(2026, 8, 1) + timedelta(days=i), 100.0 + (i % 3)) for i in range(100))


class _Yahoo:
    def __init__(self) -> None:
        self.calls: list[str] = []
        self.alone: list[date] = []  # expiries read with fetch_expiry
        self.broken = False
        self.skip: set[date] = set()
        self.listed = (EXP_20, EXP_48)
        self.closes = CLOSES
        self.stock: Any = None

    def fetch_chain(self, symbol: str, pick: Any, *, history_period: str = "6mo", provider: str = "yfinance") -> Any:
        self.calls.append(symbol)
        if symbol == "ZZZZQ":
            raise SymbolNotFound(symbol)
        if symbol == "BRK-A":
            return None
        if self.broken:
            raise RuntimeError("yahoo down")
        chosen = [d for d in pick(self.listed, {"quoteType": "EQUITY"}) if d not in self.skip]
        return ChainFetch(
            symbol=symbol, spot=SPOT, market_time=int(QUOTED_AT.timestamp()), dividend_yield=DIVIDEND,
            expiries=self.listed, chains={d: _chain(d, _flat(0.25)) for d in chosen}, closes=self.closes, stock=self.stock,
            name="Test Co", quote_type="EQUITY",
        )

    def fetch_expiry(self, symbol: str, expiry: date, *, provider: str = "yfinance") -> Any:
        self.calls.append(symbol)
        self.alone.append(expiry)
        if self.broken:
            raise RuntimeError("yahoo down")
        return None if expiry in self.skip or expiry not in self.listed else _chain(expiry, _flat(0.25))


class _Store:
    def __init__(self) -> None:
        self.points: list[tuple[date, float]] = []
        self.touched: list[str] = []
        self.totals: list[Any] = []

    async def iv30_history(self, _session: Any, symbol: str, _version: int) -> list[tuple[date, float]]:
        return list(self.points)

    async def open_interest_history(self, _session: Any, symbol: str) -> list[Any]:
        return list(self.totals)

    async def touch_tracked(self, _session: Any, symbol: str, _at: datetime) -> None:
        self.touched.append(symbol)


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> tuple[_Yahoo, _Store, list[float]]:
    yahoo, store, clock = _Yahoo(), _Store(), [0.0]
    orp.clear_cache()
    monkeypatch.setattr(orp.options_chain, "fetch_chain", yahoo.fetch_chain)
    monkeypatch.setattr(orp.options_chain, "fetch_expiry", yahoo.fetch_expiry)
    monkeypatch.setattr(orp.options_chain, "risk_free_rate", lambda: (0.04, False))
    monkeypatch.setattr(orp.earnings_calendar, "fetch_schedule", lambda _s: Schedule(next=None, past=()))
    monkeypatch.setattr(orp.store, "iv30_history", store.iv30_history)
    monkeypatch.setattr(orp.store, "open_interest_history", store.open_interest_history)
    monkeypatch.setattr(orp.store, "touch_tracked", store.touch_tracked)
    monkeypatch.setattr(orp, "_clock", lambda: clock[0])
    yield yahoo, store, clock
    orp.clear_cache()


async def _report(symbol: str = "TEST") -> Any:
    return await orp.get_report(None, symbol, now=NOW)  # type: ignore[arg-type]


async def test_a_report_from_a_chain(world: Any) -> None:
    report = await _report()
    assert report.status == "ok" and report.name == "Test Co"
    assert report.iv30 == pytest.approx(0.25, abs=1e-4)
    assert [e.expiry for e in report.expiries] == [EXP_20, EXP_48]
    assert report.chain is not None and report.chain.expiry == EXP_20
    assert report.listed_expiries == [EXP_20, EXP_48]
    assert report.quoted_at == QUOTED_AT
    assert report.at_close  # a Saturday: Friday's close
    assert any(c.description.startswith("Implied volatility, 30 days") for c in report.claims)
    assert report.earnings is not None and report.earnings.refused == "no earnings date"
    assert report.previous_close is None  # the fixture's closes end on Nov 8, before Thursday's


async def test_a_report_carries_the_previous_session_s_close(world: Any) -> None:
    yahoo, _store, _clock = world
    yahoo.closes = (*CLOSES, (date(2026, 11, 12), 97.5), (date(2026, 11, 13), 98.25))
    report = await _report()
    assert report.quoted_at == QUOTED_AT  # Friday's close, so the change is Friday's
    assert report.previous_close == 97.5


async def test_a_report_carries_the_stock_s_day_and_year(world: Any) -> None:
    yahoo, _store, _clock = world
    yahoo.stock = orp.options_chain.StockQuote(
        open=99.5, day_low=99.0, day_high=101.0, volume=61_000_000, average_volume=70_000_000,
        year_low=80.0, year_high=120.0, dividend_yield=0.012,
    )
    report = await _report()
    assert report.stock is not None
    assert (report.stock.day_low, report.stock.day_high, report.stock.volume, report.stock.average_volume) == (99.0, 101.0, 61_000_000, 70_000_000)
    assert (report.stock.year_low, report.stock.year_high, report.stock.dividend_yield, report.stock.open) == (80.0, 120.0, 0.012, 99.5)


async def test_a_report_without_the_quote_s_day_has_no_stock_block(world: Any) -> None:
    report = await _report()  # the fake fetch carries none
    assert report.stock is None
    assert (await orp.get_report(None, "BRK-A", now=NOW)).stock is None  # type: ignore[arg-type]  # no options at all


async def test_a_report_read_for_the_positions_page_records_no_view(world: Any) -> None:
    """The positions page reads the report of every underlying the owner
    holds; recording those as views would store a list of the holdings
    (positions PR 3's security review)."""
    _yahoo, store, _clock = world
    await orp.get_report(None, "HELD", now=NOW, track=False)  # type: ignore[arg-type]
    assert store.touched == []
    await orp.get_chain(None, "OTHER", EXP_20, now=NOW, track=False)  # type: ignore[arg-type]
    assert store.touched == []
    await _report("VIEWED")
    assert store.touched == ["VIEWED"]


async def test_a_view_after_an_untracked_read_is_still_recorded(world: Any) -> None:
    """The positions page's untracked build is cached; opening the options
    page inside its 15 minutes must still record the view (#128's AI review)."""
    _yahoo, store, _clock = world
    await orp.get_report(None, "HELD", now=NOW, track=False)  # type: ignore[arg-type]
    assert store.touched == []
    await orp.get_report(None, "HELD", now=NOW)  # type: ignore[arg-type]
    await orp.get_report(None, "HELD", now=NOW)  # type: ignore[arg-type]
    assert store.touched == ["HELD"]  # once, from the cached copy


async def test_a_view_waiting_on_an_untracked_build_is_still_recorded(world: Any) -> None:
    """A view that waits on the lock while the positions page's untracked
    build runs is served that build's copy, and still recorded (#128's
    second AI review)."""
    yahoo, store, _clock = world
    await asyncio.gather(
        orp.get_report(None, "HELD", now=NOW, track=False),  # type: ignore[arg-type]
        orp.get_report(None, "HELD", now=NOW),  # type: ignore[arg-type]
    )
    assert yahoo.calls == ["HELD"]  # one build
    assert store.touched == ["HELD"]


async def test_a_view_served_the_old_copy_is_still_recorded(world: Any) -> None:
    """Yahoo down: the view is served the positions page's old copy, and recorded."""
    yahoo, store, clock = world
    await orp.get_report(None, "HELD", now=NOW, track=False)  # type: ignore[arg-type]
    clock[0] = orp.CACHE_TTL_SECONDS + 1
    yahoo.broken = True
    await orp.get_report(None, "HELD", now=NOW)  # type: ignore[arg-type]
    assert store.touched == ["HELD"]


async def test_no_view_is_recorded_for_an_untracked_copy_with_no_options(world: Any) -> None:
    """A view is recorded only for a usable report, whoever built the copy."""
    _yahoo, store, _clock = world
    await orp.get_report(None, "BRK-A", now=NOW, track=False)  # type: ignore[arg-type]
    await _report("BRK-A")
    assert store.touched == []


async def test_quotes_in_a_session_are_not_the_close(world: Any) -> None:
    monday_11am_et = datetime(2026, 11, 16, 16, tzinfo=UTC)
    report = await orp.get_report(None, "TEST", now=monday_11am_et)  # type: ignore[arg-type]
    assert not report.at_close


async def test_the_report_is_cached_for_15_minutes(world: Any) -> None:
    yahoo, _store, clock = world
    await _report()
    clock[0] = orp.CACHE_TTL_SECONDS - 1
    await _report()
    assert yahoo.calls == ["TEST"]
    assert orp.is_fresh("TEST")
    clock[0] = orp.CACHE_TTL_SECONDS + 1
    assert not orp.is_fresh("TEST")
    await _report()
    assert yahoo.calls == ["TEST", "TEST"]


async def test_a_view_is_recorded_only_for_a_usable_report(world: Any) -> None:
    _yahoo, store, _clock = world
    await _report()
    no_options = await _report("BRK-A")
    assert no_options.status == "no_options" and no_options.expiries == []
    assert no_options.at_close
    assert store.touched == ["TEST"]


async def test_no_options_is_cached_for_hours(world: Any) -> None:
    yahoo, _store, clock = world
    await _report("BRK-A")
    clock[0] = 3600.0
    await _report("BRK-A")
    assert yahoo.calls == ["BRK-A"]


async def test_an_unknown_symbol_raises_and_is_not_cached(world: Any) -> None:
    yahoo, _store, _clock = world
    for _ in range(2):
        with pytest.raises(SymbolNotFound):
            await _report("ZZZZQ")
    assert yahoo.calls == ["ZZZZQ", "ZZZZQ"]


async def test_a_failed_rebuild_serves_the_stale_copy(world: Any) -> None:
    yahoo, _store, clock = world
    first = await _report()
    clock[0] = orp.CACHE_TTL_SECONDS + 1
    yahoo.broken = True
    assert await _report() == first


async def test_a_failure_with_nothing_cached_raises(world: Any) -> None:
    yahoo, _store, _clock = world
    yahoo.broken = True
    with pytest.raises(RuntimeError):
        await _report()


async def test_concurrent_requests_share_one_fetch(world: Any) -> None:
    yahoo, _store, _clock = world
    await asyncio.gather(_report(), _report(), _report())
    assert yahoo.calls == ["TEST"]


async def test_the_stored_history_ranks_todays_iv30(world: Any) -> None:
    _yahoo, store, _clock = world
    store.points = [(date(2026, 1, 1) + timedelta(days=i), 0.10 + 0.002 * i) for i in range(70)]
    report = await _report()
    assert report.history.sessions == 70
    assert report.history.percentile is not None and report.history.rank is None


async def test_a_cached_expiry_is_served_without_a_fetch(world: Any) -> None:
    yahoo, _store, _clock = world
    await _report()
    chain = await orp.get_chain(None, "TEST", EXP_48, now=NOW)  # type: ignore[arg-type]
    assert chain.expiry == EXP_48 and chain.rows
    assert yahoo.calls == ["TEST"]


async def test_an_expiry_yahoo_does_not_list_is_refused(world: Any) -> None:
    with pytest.raises(orp.ExpiryNotListed):
        await orp.get_chain(None, "TEST", date(2027, 3, 19), now=NOW)  # type: ignore[arg-type]


async def test_a_listed_expiry_not_read_yet_costs_one_fetch(world: Any) -> None:
    yahoo, _store, _clock = world
    yahoo.listed = (EXP_20, EXP_48, EXP_FAR)
    yahoo.skip = {EXP_FAR}
    await _report()
    yahoo.skip = set()
    chain = await orp.get_chain(None, "TEST", EXP_FAR, now=NOW)  # type: ignore[arg-type]
    assert chain.expiry == EXP_FAR
    assert yahoo.calls == ["TEST", "TEST"]
    # Read alone: not the front chain and two years of closes again.
    assert yahoo.alone == [EXP_FAR]


async def test_an_expiry_read_during_an_outage_is_asked_again(world: Any) -> None:
    """A failed read is an outage (the route's 503), not an expiry with
    nothing to price: it isn't remembered, and the next request asks again."""
    yahoo, _store, _clock = world
    yahoo.listed = (EXP_20, EXP_48, EXP_FAR)
    yahoo.skip = {EXP_FAR}
    await _report()
    yahoo.skip, yahoo.broken = set(), True
    with pytest.raises(RuntimeError):
        await orp.get_chain(None, "TEST", EXP_FAR, now=NOW)  # type: ignore[arg-type]
    assert not orp.has_chain("TEST", EXP_FAR)
    yahoo.broken = False
    chain = await orp.get_chain(None, "TEST", EXP_FAR, now=NOW)  # type: ignore[arg-type]
    assert chain.expiry == EXP_FAR
    assert yahoo.alone == [EXP_FAR, EXP_FAR]


async def test_an_expiry_that_failed_is_not_fetched_again(world: Any) -> None:
    """DeepSeek on PR 110: every request for it cost three Yahoo calls."""
    yahoo, _store, _clock = world
    yahoo.listed = (EXP_20, EXP_48, EXP_FAR)
    yahoo.skip = {EXP_FAR}
    await _report()
    for _ in range(2):
        with pytest.raises(orp.NoUsableQuotes):
            await orp.get_chain(None, "TEST", EXP_FAR, now=NOW)  # type: ignore[arg-type]
    assert yahoo.calls == ["TEST", "TEST"]
    # Both answer without Yahoo now: EXP_FAR is known to have nothing to price.
    assert orp.has_chain("TEST", EXP_20) and orp.has_chain("TEST", EXP_FAR)


async def test_a_database_failure_still_serves_the_report(world: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """DeepSeek on PR 110: a history read failing after a good build threw
    the build away (a 503). The history is optional; the report isn't."""
    async def broken(*_a: Any) -> Any:
        raise ConnectionError("database gone")

    monkeypatch.setattr(orp.store, "iv30_history", broken)
    monkeypatch.setattr(orp.store, "open_interest_history", broken)
    monkeypatch.setattr(orp.store, "touch_tracked", broken)
    report = await _report()
    assert report.status == "ok" and report.history.sessions == 0
    assert report.open_interest_history == []


async def test_the_report_carries_the_whole_chain_open_interest_history(world: Any) -> None:
    from types import SimpleNamespace

    _yahoo, store, _clock = world
    store.totals = [
        SimpleNamespace(
            trade_date=date(2026, 11, 12), call_open_interest=9_270_000, put_open_interest=8_780_000,
            call_volume=4_100_000, put_volume=3_900_000, expiries=24, listed=24,
        ),
        SimpleNamespace(
            trade_date=date(2026, 11, 13), call_open_interest=10_240_000, put_open_interest=9_020_000,
            call_volume=5_200_000, put_volume=6_000_000, expiries=23, listed=24,
        ),
    ]
    report = await _report()
    assert [(t.date, t.call, t.put, t.expiries, t.listed) for t in report.open_interest_history] == [
        (date(2026, 11, 12), 9_270_000, 8_780_000, 24, 24),
        (date(2026, 11, 13), 10_240_000, 9_020_000, 23, 24),
    ]
    # Each session's volume too, for the key stats' 30-session averages.
    assert [(t.call_volume, t.put_volume) for t in report.open_interest_history] == [(4_100_000, 3_900_000), (5_200_000, 6_000_000)]


async def test_a_symbol_that_fails_leaves_no_lock_behind(world: Any) -> None:
    with pytest.raises(SymbolNotFound):
        await _report("ZZZZQ")
    assert "ZZZZQ" not in orp._locks


async def test_during_an_outage_the_stale_copy_holds_for_a_while(world: Any) -> None:
    """DeepSeek on PR 110: the stale copy stayed expired, so every request
    in an outage re-ran the whole build against a failing Yahoo."""
    yahoo, _store, clock = world
    first = await _report()
    clock[0] = orp.CACHE_TTL_SECONDS + 1
    yahoo.broken = True
    assert await _report() == first
    clock[0] += orp.RETRY_AFTER_FAILURE_SECONDS - 1
    assert await _report() == first
    assert yahoo.calls == ["TEST", "TEST"]  # the second request didn't retry yet
    clock[0] += 2
    await _report()
    assert yahoo.calls == ["TEST", "TEST", "TEST"]


async def test_concurrent_requests_for_a_new_expiry_share_one_fetch(world: Any) -> None:
    yahoo, _store, _clock = world
    yahoo.listed = (EXP_20, EXP_48, EXP_FAR)
    yahoo.skip = {EXP_FAR}
    await _report()
    yahoo.skip = set()
    await asyncio.gather(*(orp.get_chain(None, "TEST", EXP_FAR, now=NOW) for _ in range(3)))  # type: ignore[arg-type]
    assert yahoo.calls == ["TEST", "TEST"]


async def test_the_page_skips_the_snapshots_detail(world: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """Each expiry's forward, smile and raw quotes are for the stored row;
    the page computed them and threw them away."""
    asked: list[bool] = []
    real = orp.om.snapshot_metrics

    def spy(*args: Any, **kw: Any) -> Any:
        asked.append(kw.get("detail", True))
        return real(*args, **kw)

    monkeypatch.setattr(orp.om, "snapshot_metrics", spy)
    report = await _report()
    assert asked == [False]
    assert report.iv30 is not None  # the figures the page shows are still there


async def test_the_live_chain_reads_the_cached_price_and_yield(world: Any) -> None:
    """The live chain takes the dividend yield from the warm cache: the path
    production takes, with a real build in it (#130's AI review)."""
    assert orp.cached_underlying("TEST") is None
    await _report()
    assert orp.cached_underlying("TEST") == (SPOT, DIVIDEND)


# ── the macro route's batch: the events' expiries read together ─────────


class _Session:
    """Records when the request's database session was let go."""

    def __init__(self, events: list[str]) -> None:
        self.events = events

    async def close(self) -> None:
        self.events.append("close")


def _pick(*days: date) -> Any:
    return lambda _listed, _quoted_at: set(days)


async def test_a_batch_reads_the_picked_expiries_together_once_per_build(world: Any) -> None:
    """Every expiry the events need is read in one batch at one quote time,
    the build's own included: a pair of a build expiry and one read minutes
    later would mix two markets' prices (the security review)."""
    yahoo, _store, _clock = world
    await _report()
    assert orp.batch_fetches("TEST", _pick(EXP_20, EXP_48), now=NOW) == 2
    read = await orp.read_batch(None, "TEST", _pick(EXP_20, EXP_48), now=NOW)  # type: ignore[arg-type]
    assert sorted(yahoo.alone) == [EXP_20, EXP_48]  # both, though the build read them
    assert set(read.smiles) == {EXP_20, EXP_48} and read.unavailable is None
    assert read.quoted_at == orp.mc.quote_time(NOW) and read.spot is not None and read.listed == (EXP_20, EXP_48)
    assert orp.batch_fetches("TEST", _pick(EXP_20, EXP_48), now=NOW) == 0
    await orp.read_batch(None, "TEST", _pick(EXP_20, EXP_48), now=NOW)  # type: ignore[arg-type]
    assert len(yahoo.alone) == 2  # kept with the build


async def test_a_batch_keeps_smiles_not_quotes_and_leaves_the_build_s_chains(world: Any) -> None:
    yahoo, _store, _clock = world
    await _report()
    before = dict(orp._cache["TEST"].built.fetched.chains)
    await orp.read_batch(None, "TEST", _pick(EXP_20), now=NOW)  # type: ignore[arg-type]
    assert orp._cache["TEST"].built.fetched.chains == before


async def test_no_database_connection_is_held_while_yahoo_is_asked(world: Any) -> None:
    yahoo, _store, _clock = world
    events: list[str] = []
    original = orp.options_chain.fetch_expiry

    def fetch_expiry(symbol: str, expiry: date, **kw: Any) -> Any:
        events.append("fetch")
        return original(symbol, expiry, **kw)

    orp.options_chain.fetch_expiry = fetch_expiry  # type: ignore[assignment]  # restored by the fixture's monkeypatch
    await _report()
    await orp.read_batch(_Session(events), "TEST", _pick(EXP_48), now=NOW)  # type: ignore[arg-type]
    assert events == ["close", "fetch"]
    events.clear()
    yahoo.skip = {EXP_48}
    orp.clear_cache()
    await _report()  # the build lacks EXP_48
    yahoo.skip = set()
    await orp.get_chain(_Session(events), "TEST", EXP_48, now=NOW)  # type: ignore[arg-type]
    assert events == ["close", "fetch"]


async def test_a_pick_reads_only_listed_expiries_and_at_most_twelve(world: Any) -> None:
    yahoo, _store, _clock = world
    await _report()
    unlisted = {date(2026, 12, 1) + timedelta(days=i) for i in range(30)}
    assert orp.batch_fetches("TEST", lambda _l, _q: unlisted | {EXP_20}, now=NOW) == 1
    await orp.read_batch(None, "TEST", lambda _l, _q: unlisted | {EXP_20}, now=NOW)  # type: ignore[arg-type]
    assert yahoo.alone == [EXP_20]
    assert orp.MAX_PICKED == 12


async def test_a_failed_batch_says_so_and_waits_before_asking_again(world: Any) -> None:
    yahoo, _store, clock = world
    await _report()
    yahoo.broken = True
    read = await orp.read_batch(None, "TEST", _pick(EXP_48), now=NOW)  # type: ignore[arg-type]
    assert read.smiles == {} and read.unavailable is not None and "try again" in read.unavailable
    assert orp.batch_fetches("TEST", _pick(EXP_48), now=NOW) == 0  # nothing asked while it waits: free
    yahoo.broken = False
    asked = len(yahoo.alone)
    assert (await orp.read_batch(None, "TEST", _pick(EXP_48), now=NOW)).unavailable is not None  # type: ignore[arg-type]
    assert len(yahoo.alone) == asked  # not asked again yet
    clock[0] += orp.RETRY_AFTER_FAILURE_SECONDS + 1
    orp._cache["TEST"].expires_at = clock[0] + 600  # the build still cached
    assert orp.batch_fetches("TEST", _pick(EXP_48), now=NOW) == 1
    read = await orp.read_batch(None, "TEST", _pick(EXP_48), now=NOW)  # type: ignore[arg-type]
    assert EXP_48 in read.smiles and read.unavailable is None


async def test_a_build_from_an_earlier_session_reads_no_batch(world: Any) -> None:
    """Served stale after a failed rebuild, the build is the session
    before's: today's quotes on it would pair two sessions."""
    yahoo, _store, _clock = world
    await _report()  # Friday's close
    monday = datetime(2026, 11, 16, 18, tzinfo=UTC)
    read = await orp.read_batch(None, "TEST", _pick(EXP_48), now=monday)  # type: ignore[arg-type]
    assert read.smiles == {} and yahoo.alone == [] and "earlier session" in (read.unavailable or "")
    assert orp.batch_fetches("TEST", _pick(EXP_48), now=monday) == 0


async def test_an_uncached_build_counts_its_worst_batch(world: Any) -> None:
    assert orp.batch_fetches("COLD", _pick(EXP_48), now=NOW) == orp.MAX_PICKED


async def test_a_symbol_with_no_options_reads_no_batch(world: Any) -> None:
    read = await orp.read_batch(None, "BRK-A", _pick(EXP_20), now=NOW)  # type: ignore[arg-type]
    assert read.smiles == {} and read.listed == () and read.spot is None
    assert orp.batch_fetches("BRK-A", _pick(EXP_20), now=NOW) == 0
