"""Reading Yahoo's option chains into plain values (ADR 0008)."""
from __future__ import annotations

import json
import math
import sys
from collections.abc import Sequence
from datetime import date
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pandas as pd
import pytest

from app.services import options_chain as oc

_COLUMNS = [
    "contractSymbol", "lastTradeDate", "strike", "lastPrice", "bid", "ask", "change",
    "percentChange", "volume", "openInterest", "impliedVolatility", "inTheMoney",
    "contractSize", "currency",
]


def _frame(rows: list[tuple[float, float, float, float | None, int, str]]) -> pd.DataFrame:
    """(strike, bid, ask, volume, open interest, contract size) rows in
    Yahoo's column layout."""
    return pd.DataFrame(
        [
            ["X", pd.Timestamp("2026-11-13", tz="UTC"), k, (b + a) / 2, b, a, 0.0, 0.0,
             float("nan") if v is None else v, oi, 0.3, False, size, "USD"]
            for k, b, a, v, oi, size in rows
        ],
        columns=_COLUMNS,
    )


class _FakeTicker:
    """Just enough of yfinance.Ticker: option_chain(), options, history()."""

    def __init__(self, expiries: Sequence[str], underlying: dict[str, Any] | None) -> None:
        self._expiries = tuple(expiries)
        self._underlying = underlying
        self.chain_calls: list[str | None] = []
        self.history_periods: list[str] = []
        self.calendar_reads = 0
        self.list_reads = 0  # ticker.options: in yfinance, the list-of-expiries request
        self.unknown = False
        self.half_empty: set[str] = set()
        self.error_page = False

    @property
    def calendar(self) -> Any:
        self.calendar_reads += 1
        return {}

    def option_chain(self, date: str | None = None) -> SimpleNamespace:
        self.chain_calls.append(date)
        if not self._expiries:
            return SimpleNamespace(calls=None, puts=None, underlying=None)
        if self.error_page:
            # A 5xx page yfinance doesn't raise on: parsing it as JSON fails.
            raise json.JSONDecodeError("Expecting value", "<html>", 0)
        if date is not None and date not in self._expiries:
            # yfinance's own words, after it has read the list of expiries.
            raise ValueError(f"Expiration `{date}` cannot be found. Available expirations are: [...]")
        if date in self.half_empty:
            return SimpleNamespace(calls=_frame([(100.0, 2.0, 2.1, 1, 1, "REGULAR")]), puts=None, underlying=None)
        calls = _frame([(100.0, 2.0, 2.1, None, 10, "REGULAR"), (105.0, 0.5, 0.6, 7, 20, "REGULAR")])
        puts = _frame([(95.0, 0.4, 0.5, 3, 5, "REGULAR"), (100.0, 1.9, 2.0, 1, 4, "ADJUSTED")])
        return SimpleNamespace(calls=calls, puts=puts, underlying=self._underlying)

    @property
    def options(self) -> tuple[str, ...]:
        self.list_reads += 1
        return self._expiries

    def history(self, period: str, auto_adjust: bool = True) -> pd.DataFrame:
        self.history_periods.append(period)
        if self.unknown == "no columns":
            return pd.DataFrame()
        if self.unknown:
            return pd.DataFrame({"Close": []})
        index = pd.DatetimeIndex(
            [pd.Timestamp("2026-11-12", tz="America/New_York"), pd.Timestamp("2026-11-13", tz="America/New_York")]
        )
        return pd.DataFrame({"Close": [99.0, 100.0]}, index=index)


_UNDERLYING = {
    "regularMarketPrice": 100.25,
    "regularMarketTime": 1_794_603_600,
    "trailingAnnualDividendYield": 0.01,
    "quoteType": "EQUITY",
}


def _install(monkeypatch: pytest.MonkeyPatch, ticker: _FakeTicker) -> None:
    fake = MagicMock()
    fake.Ticker.return_value = ticker
    monkeypatch.setitem(sys.modules, "yfinance", fake)


def test_reads_the_front_chain_from_the_first_call_and_only_the_picked_others(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ticker = _FakeTicker(["2026-11-16", "2026-11-20", "2026-12-18"], _UNDERLYING)
    _install(monkeypatch, ticker)

    fetched = oc.fetch_chain("AAPL", lambda listed, _quote: [listed[0], listed[2]])

    assert fetched is not None
    assert ticker.chain_calls == [None, "2026-12-18"]  # the front chain came with the first call
    # The next report date is the schedule's (earnings_calendar), not this fetch's.
    assert ticker.calendar_reads == 0
    assert fetched.expiries == (date(2026, 11, 16), date(2026, 11, 20), date(2026, 12, 18))
    assert sorted(fetched.chains) == [date(2026, 11, 16), date(2026, 12, 18)]
    assert fetched.spot == 100.25
    assert fetched.market_time == 1_794_603_600
    assert fetched.dividend_yield == 0.01
    assert fetched.closes == ((date(2026, 11, 12), 99.0), (date(2026, 11, 13), 100.0))


def test_quotes_carry_plain_numbers_and_flag_adjusted_contracts(monkeypatch: pytest.MonkeyPatch) -> None:
    _install(monkeypatch, _FakeTicker(["2026-11-16"], _UNDERLYING))

    chain = oc.fetch_chain("AAPL", lambda listed, _quote: listed).chains[date(2026, 11, 16)]  # type: ignore[union-attr]

    first = chain.calls[0]
    assert (first.strike, first.bid, first.ask, first.volume, first.open_interest) == (100.0, 2.0, 2.1, 0, 10)
    assert first.mid == pytest.approx(2.05)
    assert first.regular is True
    assert chain.puts[1].regular is False  # an ADJUSTED contract (after a split or merger)


def test_a_ticker_without_listed_options_reads_as_none(monkeypatch: pytest.MonkeyPatch) -> None:
    _install(monkeypatch, _FakeTicker([], None))
    assert oc.fetch_chain("BRK-A", lambda listed, _quote: listed) is None


def test_a_symbol_yahoo_does_not_know_is_not_found(monkeypatch: pytest.MonkeyPatch) -> None:
    """No options and no prices: a 404 on the page, not "no options"."""
    ticker = _FakeTicker([], None)
    ticker.unknown = True
    _install(monkeypatch, ticker)
    with pytest.raises(oc.SymbolNotFound):
        oc.fetch_chain("ZZZZQ", lambda listed, _quote: listed)


def test_an_expiry_yahoo_does_not_list_is_not_fetched(monkeypatch: pytest.MonkeyPatch) -> None:
    ticker = _FakeTicker(["2026-11-16"], _UNDERLYING)
    _install(monkeypatch, ticker)

    fetched = oc.fetch_chain("AAPL", lambda _listed, _quote: [date(2027, 1, 15)])

    assert fetched is not None and fetched.chains == {}
    assert ticker.chain_calls == [None]


def test_the_rate_is_the_13_week_bill_yield_cached(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []

    def fake_irx() -> float | None:
        calls.append(1)
        return 4.21

    oc.clear_rate_cache()
    monkeypatch.setattr(oc, "fetch_irx", fake_irx)
    assert oc.risk_free_rate() == (pytest.approx(0.0421), False)
    assert oc.risk_free_rate() == (pytest.approx(0.0421), False)
    assert len(calls) == 1
    oc.clear_rate_cache()


def test_the_rate_falls_back_to_an_assumed_value_and_says_so(monkeypatch: pytest.MonkeyPatch) -> None:
    def broken() -> float | None:
        raise RuntimeError("yahoo down")

    oc.clear_rate_cache()
    monkeypatch.setattr(oc, "fetch_irx", broken)
    assert oc.risk_free_rate() == (oc.ASSUMED_RATE, True)
    oc.clear_rate_cache()


def test_an_expiry_missing_one_side_is_dropped_not_the_ticker(monkeypatch: pytest.MonkeyPatch) -> None:
    """DeepSeek on PR 109: puts None raised AttributeError and lost the day."""
    ticker = _FakeTicker(["2026-11-16", "2026-12-18"], _UNDERLYING)
    ticker.half_empty = {"2026-12-18"}
    _install(monkeypatch, ticker)
    fetched = oc.fetch_chain("AAPL", lambda listed, _quote: listed)
    assert fetched is not None and sorted(fetched.chains) == [date(2026, 11, 16)]


@pytest.mark.parametrize(("raw", "expected"), [(0.0216, 0.0216), (2.16, 0.0216), (None, 0.0)])
def test_the_dividend_yield_is_a_fraction(monkeypatch: pytest.MonkeyPatch, raw: Any, expected: float) -> None:
    """Yahoo sends trailingAnnualDividendYield as a fraction (KO 0.0216)
    beside dividendYield in percent (2.14); a percent read as a fraction
    would make the fallback forward 100 times wrong."""
    _install(monkeypatch, _FakeTicker(["2026-11-16"], {**_UNDERLYING, "trailingAnnualDividendYield": raw}))
    fetched = oc.fetch_chain("KO", lambda listed, _quote: listed)
    assert fetched is not None and fetched.dividend_yield == pytest.approx(expected)


_DAY_AND_YEAR = {
    "regularMarketOpen": 99.5,
    "regularMarketDayLow": 99.0,
    "regularMarketDayHigh": 101.0,
    "regularMarketVolume": 61_234_567,
    "averageDailyVolume3Month": 70_000_000,
    "fiftyTwoWeekLow": 80.0,
    "fiftyTwoWeekHigh": 120.0,
}


def test_the_fetch_carries_the_stock_s_day_and_year_from_the_same_quote(monkeypatch: pytest.MonkeyPatch) -> None:
    """The options page's key stats (the front-door plan's step 4): Yahoo's
    option quote carries the underlying's day and year, so they cost no call."""
    ticker = _FakeTicker(["2026-11-16"], {**_UNDERLYING, **_DAY_AND_YEAR})
    _install(monkeypatch, ticker)
    fetched = oc.fetch_chain("SPY", lambda listed, _quote: listed)
    assert fetched is not None
    assert fetched.stock == oc.StockQuote(
        open=99.5, day_low=99.0, day_high=101.0, volume=61_234_567, average_volume=70_000_000,
        year_low=80.0, year_high=120.0, dividend_yield=0.01,
    )


@pytest.mark.parametrize("raw", [None, "abc", math.nan, math.inf, -1.0, 0.0, [1.0], True])
def test_a_price_that_isnt_one_is_no_figure(monkeypatch: pytest.MonkeyPatch, raw: Any) -> None:
    prices = ("regularMarketOpen", "regularMarketDayLow", "regularMarketDayHigh", "fiftyTwoWeekLow", "fiftyTwoWeekHigh")
    _install(monkeypatch, _FakeTicker(["2026-11-16"], {**_UNDERLYING, **_DAY_AND_YEAR, **dict.fromkeys(prices, raw)}))
    fetched = oc.fetch_chain("SPY", lambda listed, _quote: listed)
    assert fetched is not None and fetched.stock is not None
    stock = fetched.stock
    assert (stock.open, stock.day_low, stock.day_high, stock.year_low, stock.year_high) == (None,) * 5


@pytest.mark.parametrize(("raw", "expected"), [("12", 12), (12.0, 12), (0, 0), (None, None), (-5, None), (math.nan, None), ("abc", None), (1e13, None)])
def test_a_volume_is_a_whole_count_of_shares(monkeypatch: pytest.MonkeyPatch, raw: Any, expected: int | None) -> None:
    # 0 is a volume (before the open); a negative, NaN or absurd one isn't.
    quote = {**_UNDERLYING, **_DAY_AND_YEAR, "regularMarketVolume": raw, "averageDailyVolume3Month": raw}
    _install(monkeypatch, _FakeTicker(["2026-11-16"], quote))
    fetched = oc.fetch_chain("SPY", lambda listed, _quote: listed)
    assert fetched is not None and fetched.stock is not None
    assert (fetched.stock.volume, fetched.stock.average_volume) == (expected, expected)


def test_a_quote_with_none_of_the_day_and_year_has_no_stock_block(monkeypatch: pytest.MonkeyPatch) -> None:
    _install(monkeypatch, _FakeTicker(["2026-11-16"], {**_UNDERLYING, "trailingAnnualDividendYield": None}))
    fetched = oc.fetch_chain("SPY", lambda listed, _quote: listed)
    assert fetched is not None and fetched.stock is None


def test_a_range_upside_down_is_no_range(monkeypatch: pytest.MonkeyPatch) -> None:
    quote = {**_UNDERLYING, **_DAY_AND_YEAR, "regularMarketDayLow": 102.0, "fiftyTwoWeekHigh": 70.0}
    _install(monkeypatch, _FakeTicker(["2026-11-16"], quote))
    fetched = oc.fetch_chain("SPY", lambda listed, _quote: listed)
    assert fetched is not None and fetched.stock is not None
    assert (fetched.stock.day_low, fetched.stock.day_high, fetched.stock.year_low, fetched.stock.year_high) == (None,) * 4


@pytest.mark.parametrize(("raw", "expected"), [(0.0216, 0.0216), (2.16, 0.0216), (0.0, 0.0), (None, None), (-0.01, None), ("abc", None)])
def test_the_stock_s_dividend_yield_is_a_fraction_or_none(monkeypatch: pytest.MonkeyPatch, raw: Any, expected: float | None) -> None:
    # Unlike the forward's fallback, a missing yield shows as none, not 0%.
    _install(monkeypatch, _FakeTicker(["2026-11-16"], {**_UNDERLYING, **_DAY_AND_YEAR, "trailingAnnualDividendYield": raw}))
    fetched = oc.fetch_chain("KO", lambda listed, _quote: listed)
    assert fetched is not None and fetched.stock is not None
    assert fetched.stock.dividend_yield == (None if expected is None else pytest.approx(expected))


def test_the_picker_sees_the_quote_and_the_fetch_carries_name_and_estimate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The report fetches a stock's earnings schedule (not a fund's) before
    choosing expiries, so the picker gets the quote."""
    quote = {**_UNDERLYING, "longName": "Apple Inc.", "isEarningsDateEstimate": True}
    ticker = _FakeTicker(["2026-11-16"], quote)
    _install(monkeypatch, ticker)
    seen: list[str] = []

    def pick(listed: tuple[date, ...], underlying: dict[str, Any]) -> list[date]:
        seen.append(underlying["quoteType"])
        return list(listed)

    fetched = oc.fetch_chain("AAPL", pick, history_period="2y")
    assert seen == ["EQUITY"]
    assert fetched is not None
    assert (fetched.name, fetched.earnings_estimated, fetched.quote_type) == ("Apple Inc.", True, "EQUITY")
    assert ticker.history_periods == ["2y"]


def test_a_frame_without_columns_is_not_found_too(monkeypatch: pytest.MonkeyPatch) -> None:
    """DeepSeek on PR 110: ["Close"] on a column-less frame raised KeyError (a 503)."""
    ticker = _FakeTicker([], None)
    ticker.unknown = "no columns"  # type: ignore[assignment]
    _install(monkeypatch, ticker)
    with pytest.raises(oc.SymbolNotFound):
        oc.fetch_chain("ZZZZQ", lambda listed, _quote: listed)


def test_without_a_price_the_last_close_is_the_spot(monkeypatch: pytest.MonkeyPatch) -> None:
    """Edge-case review: the fallback ran after the smiles were built, so
    their forward check saw no spot. It is resolved at the source now."""
    _install(monkeypatch, _FakeTicker(["2026-11-16"], {**_UNDERLYING, "regularMarketPrice": None}))
    fetched = oc.fetch_chain("TEST", lambda listed, _q: list(listed))
    assert fetched is not None and fetched.closes
    _day, latest_close = max(fetched.closes)  # by date, whatever the order
    assert fetched.spot == latest_close > 0


def test_a_row_without_a_strike_is_dropped() -> None:
    frame = pd.DataFrame(
        {"strike": [0.0, float("nan"), 100.0], "bid": [1.0, 1.0, 1.0], "ask": [1.1, 1.1, 1.1],
         "volume": [1, 1, 1], "openInterest": [1, 1, 1], "contractSize": ["REGULAR"] * 3}
    )
    assert [q.strike for q in oc._quotes(frame)] == [100.0]


@pytest.mark.parametrize(
    ("raw", "kept"),
    [(-5, 0), (25, 25), (10_000_000, 10_000_000), (10_000_001, 0), (1e19, 0), (float("nan"), 0), (None, 0)],
)
def test_a_count_out_of_range_is_no_count(raw: object, kept: int) -> None:
    """Yahoo's open interest and volume are counts: a negative one would
    lower a total and move max pain, and one past a bigint would fail the
    nightly totals insert and take that session's strikes with it (#186's
    security review). The bound is the tastytrade path's (owner_live_chain)."""
    frame = pd.DataFrame(
        {"strike": [100.0], "bid": [1.0], "ask": [1.1], "volume": [raw], "openInterest": [raw], "contractSize": ["REGULAR"]}
    )
    (quote,) = oc._quotes(frame)
    assert (quote.open_interest, quote.volume) == (kept, kept)


def test_one_expiry_is_read_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    """The page's next expiry: its quotes only, no front chain's quote and no
    closes, so two Yahoo requests (yfinance asks for the list first), not three."""
    ticker = _FakeTicker(["2026-11-16", "2026-12-18"], _UNDERLYING)
    _install(monkeypatch, ticker)

    quotes = oc.fetch_expiry("AAPL", date(2026, 12, 18))

    assert quotes is not None and quotes.expiry == date(2026, 12, 18)
    assert [q.strike for q in quotes.calls] == [100.0, 105.0]
    assert ticker.list_reads == 1  # the listing checked once, then
    assert ticker.chain_calls == ["2026-12-18"]  # this expiry: no front chain
    assert ticker.history_periods == []  # and no closes


def test_one_expiry_read_during_a_yahoo_outage_fails_rather_than_reading_as_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """None would mark the expiry as having nothing to price, cached with the
    report and logged as a success (the security review of this change)."""
    ticker = _FakeTicker(["2026-11-16", "2026-12-18"], _UNDERLYING)
    ticker.error_page = True
    _install(monkeypatch, ticker)
    with pytest.raises(ValueError):
        oc.fetch_expiry("AAPL", date(2026, 12, 18))


@pytest.mark.parametrize(
    ("expiries", "half_empty", "asked"),
    [
        (["2026-11-16"], set(), "2027-01-15"),  # not listed (any more): yfinance raises ValueError
        (["2026-11-16", "2026-12-18"], {"2026-12-18"}, "2026-12-18"),  # one side missing
        ([], set(), "2026-12-18"),  # no options at all
    ],
)
def test_one_expiry_without_two_sides_reads_as_none(
    monkeypatch: pytest.MonkeyPatch, expiries: list[str], half_empty: set[str], asked: str
) -> None:
    ticker = _FakeTicker(expiries, _UNDERLYING)
    ticker.half_empty = half_empty
    _install(monkeypatch, ticker)
    assert oc.fetch_expiry("AAPL", date.fromisoformat(asked)) is None
