"""Held to expiry: what each option position closed early would have made
held to its expiry, from the journal's legs and the underlying's close that
day (Yahoo, in memory). Positions are built by the journal from made-up
trades; Yahoo is faked."""
from __future__ import annotations

import logging
import time
from datetime import UTC, date, datetime

import pytest

from app.schemas.owner import OwnerTrade
from app.services import held_to_expiry as hte
from app.services import trade_journal as tj
from tests.test_trade_journal import occ, t

DEC18 = date(2026, 12, 18)
MONDAY = datetime(2026, 12, 21, 15, tzinfo=UTC)


class _Yahoo:
    def __init__(self, prices: dict[str, hte.Prices | Exception], delay: float = 0.0) -> None:
        self.prices = prices
        self.delay = delay
        self.calls: list[tuple[str, date]] = []

    def __call__(self, symbol: str, start: date) -> hte.Prices:
        self.calls.append((symbol, start))
        if self.delay:
            time.sleep(self.delay)
        found = self.prices.get(symbol, hte.Prices(closes={}))
        if isinstance(found, Exception):
            raise found
        return found


@pytest.fixture(autouse=True)
def _fresh() -> None:
    hte.reset()


def _yahoo(monkeypatch: pytest.MonkeyPatch, prices: dict[str, hte.Prices | Exception], delay: float = 0.0) -> _Yahoo:
    fake = _Yahoo(prices, delay)
    monkeypatch.setattr(hte, "fetch_prices", fake)
    return fake


def _vertical(expiry: str = "2026-12-18", underlying: str = "NVDA", root: str | None = None, order: int = 10) -> list[OwnerTrade]:
    """A call vertical sold for 180 and bought back for 100: 80 made."""
    root = root or underlying
    short, long_ = occ(expiry, "C", 175, root), occ(expiry, "C", 180, root)
    return [
        t(order, "2026-10-01", "Sell to Open", short, 1, 480.0, order=order, underlying=underlying),
        t(order + 1, "2026-10-01", "Buy to Open", long_, 1, -300.0, order=order, underlying=underlying),
        t(order + 2, "2026-10-21", "Buy to Close", short, 1, -200.0, order=order + 1, underlying=underlying),
        t(order + 3, "2026-10-21", "Sell to Close", long_, 1, 100.0, order=order + 1, underlying=underlying),
    ]


async def _held(trades: list[OwnerTrade], now: datetime = MONDAY) -> hte.HeldToExpiry:
    return await hte.held_to_expiry(tj.build_journal(trades), now=now)


@pytest.mark.parametrize(("close", "held"), [(170.0, 180.0), (178.0, -120.0), (185.0, -320.0)])
async def test_a_vertical_closed_early_against_holding_it(monkeypatch: pytest.MonkeyPatch, close: float, held: float) -> None:
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: close})})
    result = await _held(_vertical())
    (p,) = result.positions
    assert (p.underlying, p.expiry, p.closed_on) == ("NVDA", DEC18, date(2026, 10, 21))
    assert p.realized == pytest.approx(80.0)
    assert p.settle == pytest.approx(close)
    assert p.held == pytest.approx(held)
    assert result.not_yet == [] and result.left_out == []
    # One history per underlying, from 1 January of the year it was first
    # traded: Yahoo needn't learn the day.
    assert yahoo.calls == [("NVDA", date(2026, 1, 1))]


async def test_a_position_that_reached_its_expiry_is_not_listed(monkeypatch: pytest.MonkeyPatch) -> None:
    yahoo = _yahoo(monkeypatch, {})
    c = occ("2026-12-18", "C", 190)
    result = await _held([
        t(1, "2026-11-01", "Sell to Open", c, 1, 140.0, order=20),
        t(2, "2026-12-18", None, c, 1, 0.0, sub="Expiration", kind="Receive Deliver"),
    ])
    assert result.positions == [] and result.not_yet == [] and result.left_out == []
    assert yahoo.calls == []


async def test_an_expiry_still_ahead_is_not_yet_and_asks_yahoo_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    yahoo = _yahoo(monkeypatch, {})
    result = await _held(_vertical("2027-01-15"))
    (out,) = result.not_yet
    assert (out.underlying, out.expiry) == ("NVDA", date(2027, 1, 15))
    assert "hasn't" in out.reason
    assert result.positions == [] and yahoo.calls == []


@pytest.mark.parametrize(
    ("now", "closes", "listed"),
    [
        # 3 pm New York on the expiry day: the session is still open.
        (datetime(2026, 12, 18, 20, tzinfo=UTC), {DEC18: 170.0}, "not_yet"),
        # 4:10 pm: the bar may still hold the last trade, not the closing auction's price.
        (datetime(2026, 12, 18, 21, 10, tzinfo=UTC), {DEC18: 170.0}, "not_yet"),
        # 4:30 pm, Yahoo's bar for the day not out yet.
        (datetime(2026, 12, 18, 21, 30, tzinfo=UTC), {}, "not_yet"),
        (datetime(2026, 12, 18, 21, 30, tzinfo=UTC), {DEC18: 170.0}, "positions"),
    ],
)
async def test_the_expiry_day_itself(monkeypatch: pytest.MonkeyPatch, now: datetime, closes: dict[date, float], listed: str) -> None:
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes=closes or {date(2026, 12, 17): 171.0})})
    result = await _held(_vertical(), now=now)
    assert len(getattr(result, listed)) == 1
    assert len(result.positions) + len(result.not_yet) + len(result.left_out) == 1


@pytest.mark.parametrize(("hour", "minute", "listed"), [(17, 30, "not_yet"), (18, 30, "positions")])
async def test_a_half_day_expiry_closes_at_one(monkeypatch: pytest.MonkeyPatch, hour: int, minute: int, listed: str) -> None:
    # 27 Nov 2026, the day after Thanksgiving: NYSE closes at 1 pm (18:00 UTC).
    half_day = date(2026, 11, 27)
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={half_day: 170.0})})
    result = await _held(_vertical("2026-11-27"), now=datetime(2026, 11, 27, hour, minute, tzinfo=UTC))
    assert len(getattr(result, listed)) == 1


def _long_call(opened: str, closed: str, expiry: str, strike: float, paid: float, sold: float) -> list[OwnerTrade]:
    c = occ(expiry, "C", strike)
    return [
        t(30, opened, "Buy to Open", c, 1, -paid, order=30),
        t(31, closed, "Sell to Close", c, 1, sold, order=31),
    ]


@pytest.mark.parametrize(
    ("opened", "ratio", "settle"),
    [
        ("2024-05-01", 10.0, 1260.0),  # a 10-for-1 split after the open: the close back in the terms it opened on
        ("2024-06-10", 10.0, 126.0),  # opened on the ex-date: already in the new terms
        ("2024-05-01", 0.1, 12.6),  # a reverse split
    ],
)
async def test_a_split_after_the_open_puts_the_close_in_the_position_s_terms(
    monkeypatch: pytest.MonkeyPatch, opened: str, ratio: float, settle: float
) -> None:
    expiry = date(2024, 6, 21)
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={expiry: 126.0}, splits=((date(2024, 6, 10), ratio),))})
    result = await _held(_long_call(opened, "2024-06-12", "2024-06-21", 1000, 2500.0, 3000.0))
    (p,) = result.positions
    assert p.settle == pytest.approx(settle)
    assert p.held == pytest.approx(-2500.0 + 100 * max(settle - 1000, 0))


async def test_a_split_after_the_expiry_puts_the_close_back_too(monkeypatch: pytest.MonkeyPatch) -> None:
    # Yahoo's close for 17 May 2024 comes back a tenth after June's 10-for-1.
    expiry = date(2024, 5, 17)
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={expiry: 92.0}, splits=((date(2024, 6, 10), 10.0),))})
    (p,) = (await _held(_long_call("2024-05-01", "2024-05-10", "2024-05-17", 900, 2500.0, 3000.0))).positions
    assert p.settle == pytest.approx(920.0) and p.held == pytest.approx(-2500.0 + 2000.0)


async def test_a_split_before_the_open_changes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    expiry = date(2024, 7, 19)
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={expiry: 125.0}, splits=((date(2024, 6, 10), 10.0),))})
    (p,) = (await _held(_long_call("2024-07-01", "2024-07-08", "2024-07-19", 120, 400.0, 450.0))).positions
    assert p.settle == pytest.approx(125.0) and p.held == pytest.approx(100.0)


@pytest.mark.parametrize(
    ("trades", "reason"),
    [
        # A calendar: the far leg's value at the near expiry needs a past IV.
        ([
            t(1, "2026-10-01", "Sell to Open", occ("2026-12-18", "C", 180), 1, 300.0, order=50),
            t(2, "2026-10-01", "Buy to Open", occ("2027-01-15", "C", 180), 1, -500.0, order=50),
            t(3, "2026-10-21", "Buy to Close", occ("2026-12-18", "C", 180), 1, -100.0, order=51),
            t(4, "2026-10-21", "Sell to Close", occ("2027-01-15", "C", 180), 1, 350.0, order=51),
        ], "different dates"),
        (_vertical(underlying="SPX", root="SPXW"), "index"),
        (_vertical(underlying="XSP"), "index"),
        # An adjusted option after a corporate action: its deliverable isn't 100 shares.
        (_vertical(underlying="NVDA", root="NVDA1"), "adjusted"),
        # Nothing but a ticker reaches Yahoo's address.
        (_vertical(underlying="NVDA?", root="NVDA"), "isn't a ticker"),
    ],
)
async def test_what_it_cannot_value_is_left_out_with_the_reason(
    monkeypatch: pytest.MonkeyPatch, trades: list[OwnerTrade], reason: str
) -> None:
    yahoo = _yahoo(monkeypatch, {})
    result = await _held(trades)
    (out,) = result.left_out
    assert reason in out.reason
    assert result.positions == [] and yahoo.calls == []


async def test_a_class_share_reads_as_yahoo_s_ticker(monkeypatch: pytest.MonkeyPatch) -> None:
    # tastytrade writes BRK/B, the option's root is BRKB, Yahoo's ticker is BRK-B.
    yahoo = _yahoo(monkeypatch, {"BRK-B": hte.Prices(closes={DEC18: 170.0})})
    (p,) = (await _held(_vertical(underlying="BRK/B", root="BRKB"))).positions
    assert p.underlying == "BRK/B" and p.held == pytest.approx(180.0)
    assert yahoo.calls[0][0] == "BRK-B"


async def test_yahoo_failing_leaves_out_only_its_underlying_for_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = _Clock()
    monkeypatch.setattr(hte, "_clock", clock)
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 170.0}), "AMD": RuntimeError("AMD: no data")})
    trades = _vertical() + _vertical(underlying="AMD", order=60)
    result = await _held(trades)
    assert [p.underlying for p in result.positions] == ["NVDA"]
    (out,) = result.left_out
    assert out.underlying == "AMD" and "couldn't be read" in out.reason
    # NVDA's history is kept hours, AMD's failure 15 minutes: a ticker Yahoo
    # stopped listing isn't asked about on every visit.
    assert [o.reason for o in (await _held(trades)).left_out] == [out.reason]
    assert [s for s, _ in yahoo.calls] == ["NVDA", "AMD"]
    clock.now += 16 * 60
    await _held(trades)
    assert [s for s, _ in yahoo.calls] == ["NVDA", "AMD", "AMD"]


async def test_no_close_on_a_past_expiry_day_is_left_out_not_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={date(2026, 12, 17): 171.0})})
    result = await _held(_vertical())
    (out,) = result.left_out
    assert "no close" in out.reason and result.positions == []


async def test_a_ticker_yahoo_has_nothing_for_is_asked_again_after_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = _Clock()
    monkeypatch.setattr(hte, "_clock", clock)
    yahoo = _yahoo(monkeypatch, {})
    (out,) = (await _held(_vertical())).left_out
    assert "no prices" in out.reason
    await _held(_vertical())
    assert len(yahoo.calls) == 1
    clock.now += 16 * 60
    await _held(_vertical())
    assert len(yahoo.calls) == 2


class YFRateLimitError(Exception):
    """Named as yfinance's is: the module goes by the class's name."""


async def test_a_rate_limit_pauses_every_read_for_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = _Clock()
    monkeypatch.setattr(hte, "_clock", clock)
    trades = [*_vertical(underlying="AAA", order=100), *_vertical(underlying="BBB", order=110), *_vertical(underlying="CCC", order=120)]
    yahoo = _yahoo(monkeypatch, {"AAA": YFRateLimitError("Too Many Requests. Rate limited. Try after a while.")})
    result = await _held(trades)
    assert [s for s, _ in yahoo.calls] == ["AAA"]
    assert [o.reason for o in result.left_out] == [hte.THROTTLED] * 3
    # The next visit asks Yahoo nothing, about the other tickers either.
    clock.now += 60
    assert [o.reason for o in (await _held(trades)).left_out] == [hte.THROTTLED] * 3
    assert len(yahoo.calls) == 1
    # After the pause Yahoo is asked again: still throttling, so once.
    clock.now += 15 * 60
    await _held(trades)
    assert [s for s, _ in yahoo.calls] == ["AAA", "AAA"]


async def test_a_close_that_overflows_is_left_out_not_sent_as_null(monkeypatch: pytest.MonkeyPatch) -> None:
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 1e300}, splits=((date(2026, 11, 2), 1e10),))})
    (out,) = (await _held(_vertical())).left_out
    assert out.reason == hte.NOT_A_PRICE


async def test_a_slow_yahoo_is_cut_off_by_the_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hte, "DEADLINE_SECONDS", 0.1)
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 170.0})}, delay=0.3)
    (out,) = (await _held(_vertical())).left_out
    assert "in time" in out.reason


async def test_at_most_so_many_fetches_a_read_and_the_rest_next_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hte, "MAX_FETCHES", 1)
    amd = [
        t(70, "2026-10-01", "Sell to Open", occ("2026-12-18", "C", 175, "AMD"), 1, 480.0, order=70, underlying="AMD"),
        t(71, "2026-11-02", "Buy to Close", occ("2026-12-18", "C", 175, "AMD"), 1, -200.0, order=71, underlying="AMD"),
    ]
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 170.0}), "AMD": hte.Prices(closes={DEC18: 170.0})})
    result = await _held(_vertical() + amd)
    # The most recently closed first: AMD closed in November.
    assert [p.underlying for p in result.positions] == ["AMD"]
    (out,) = result.left_out
    assert out.underlying == "NVDA" and "one read" in out.reason
    assert [s for s, _ in yahoo.calls] == ["AMD"]
    # AMD's history is kept, so the next read's one fetch goes to NVDA.
    result = await _held(_vertical() + amd)
    assert sorted(p.underlying for p in result.positions) == ["AMD", "NVDA"]
    assert [s for s, _ in yahoo.calls] == ["AMD", "NVDA"]


def _covered_call(stock_closed: str, call_closed: str) -> list[OwnerTrade]:
    c = occ("2026-12-18", "C", 180)
    return [
        t(80, "2026-10-01", "Buy to Open", "NVDA", 100, -17000.0, order=80),
        t(81, "2026-10-01", "Sell to Open", c, 1, 300.0, order=80),
        t(82, call_closed, "Buy to Close", c, 1, -100.0, order=81),
        t(83, stock_closed, "Sell to Close", "NVDA", 100, 17500.0, order=82),
    ]


async def test_a_stock_leg_is_valued_at_the_close(monkeypatch: pytest.MonkeyPatch) -> None:
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 185.0})})
    (p,) = (await _held(_covered_call("2026-10-21", "2026-10-21"))).positions
    assert p.realized == pytest.approx(700.0)
    # -16,700 opened, 100 shares at 185, the call 5 in the money.
    assert p.held == pytest.approx(-16700.0 + 18500.0 - 500.0)


async def test_stock_kept_past_the_expiry_is_left_out(monkeypatch: pytest.MonkeyPatch) -> None:
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 185.0})})
    (out,) = (await _held(_covered_call("2026-12-22", "2026-12-01"))).left_out
    assert "after its expiry" in out.reason


async def test_the_log_names_no_ticker(monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    # The underlyings traded are the owner's: logged as counts (docs/security.md A09).
    _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 170.0}), "AMD": RuntimeError("AMD: no data")})
    with caplog.at_level(logging.INFO, logger="app"):
        await _held(_vertical() + _vertical(underlying="AMD", order=60))
    records = [r for r in caplog.records if r.name.startswith("app")]
    assert records, "nothing logged: the call isn't logged at all"
    for record in records:
        text = str(record.__dict__) + (record.exc_text or "")
        assert "NVDA" not in text and "AMD" not in text


def test_nothing_is_written_to_the_database() -> None:
    # Not the prices route's ingest either: it would store every ticker traded.
    with open(hte.__file__, encoding="utf-8") as fh:
        source = fh.read()
    for name in ("AsyncSession", "SessionLocal", "market_repository", "data_ingestion", "market_prices"):
        assert name not in source, name


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


async def test_an_intraday_bar_is_never_taken_for_the_close(monkeypatch: pytest.MonkeyPatch) -> None:
    # A 3 pm read, for an older expiry, holds today's bar as it stood then.
    dec11 = date(2026, 12, 11)
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={dec11: 160.0, DEC18: 175.0})})
    trades = _vertical() + _vertical("2026-12-11", order=90)
    first = await _held(trades, now=datetime(2026, 12, 18, 20, tzinfo=UTC))
    assert (len(first.positions), len(first.not_yet)) == (1, 1)
    yahoo.prices["NVDA"] = hte.Prices(closes={dec11: 160.0, DEC18: 178.0})
    later = await _held(trades, now=datetime(2026, 12, 18, 21, 30, tzinfo=UTC))
    assert {p.expiry: p.settle for p in later.positions} == {dec11: 160.0, DEC18: 178.0}
    assert len(yahoo.calls) == 2


async def test_a_close_yahoo_posts_later_is_read_again(monkeypatch: pytest.MonkeyPatch) -> None:
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={date(2026, 12, 17): 171.0})})
    first = await _held(_vertical(), now=datetime(2026, 12, 18, 21, 30, tzinfo=UTC))
    assert len(first.not_yet) == 1
    yahoo.prices["NVDA"] = hte.Prices(closes={date(2026, 12, 17): 171.0, DEC18: 170.0})
    later = await _held(_vertical(), now=datetime(2026, 12, 18, 21, 40, tzinfo=UTC))
    assert len(later.positions) == 1 and len(yahoo.calls) == 2


async def test_a_close_yahoo_skipped_is_not_asked_for_again(monkeypatch: pytest.MonkeyPatch) -> None:
    # A gap before the last bar won't fill in: left out, the history kept.
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={date(2026, 12, 17): 171.0, date(2026, 12, 21): 172.0})})
    for _ in range(2):
        (out,) = (await _held(_vertical())).left_out
        assert "no close" in out.reason
    assert len(yahoo.calls) == 1


async def test_an_earlier_opening_than_what_is_kept_is_fetched_again(monkeypatch: pytest.MonkeyPatch) -> None:
    yahoo = _yahoo(monkeypatch, {"NVDA": hte.Prices(closes={DEC18: 170.0, date(2026, 11, 20): 170.0})})
    await _held(_vertical())
    earlier = _vertical("2026-11-20", order=90)
    for trade in earlier[:2]:  # opened the year before the history kept
        trade.date, trade.executed_at = "2025-12-01", "2025-12-01T15:00:00+00:00"
    await _held(_vertical() + earlier)
    assert yahoo.calls == [("NVDA", date(2026, 1, 1)), ("NVDA", date(2025, 1, 1))]


async def test_at_most_so_many_histories_are_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hte, "KEPT_AT_MOST", 2)
    clock = _Clock()
    monkeypatch.setattr(hte, "_clock", clock)
    tickers = ["AAA", "BBB", "CCC"]
    _yahoo(monkeypatch, {s: hte.Prices(closes={DEC18: 170.0}) for s in tickers})
    for i, ticker in enumerate(tickers):
        clock.now += 1
        await _held(_vertical(underlying=ticker, order=100 + 10 * i))
    assert set(hte._kept) == {"BBB", "CCC"}  # the one kept longest ago went first
