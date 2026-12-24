"""
Yahoo's option chains, read into plain values (ADR 0008).

One ``option_chain()`` call with no date returns the list of expiries,
the front expiry's chain and the underlying quote; every other expiry is
one more call, so callers pick only the expiries they need. Daily closes
come along for realized volatility. ``fetch_expiry`` reads one expiry
alone, for the page's next one. Everything here is blocking (yfinance
is), and callers run it on the options thread.

The next report date isn't read here: ``earnings_calendar`` has the one
rule for it, which the page and the daily snapshot share.

Yahoo's own ``impliedVolatility`` column is not read: on illiquid strikes
it was junk (up to 154%), so every IV is computed from bid and ask in
``options_metrics``.
"""
from __future__ import annotations

import asyncio
import logging
import math
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from typing import Any, TypeVar

logger = logging.getLogger(__name__)

# The 13-week Treasury bill yield when ^IRX can't be read. A wrong rate
# moves a 30-day IV by a few hundredths of a point.
ASSUMED_RATE = 0.04
RATE_TTL_SECONDS = 12 * 3600
HISTORY_PERIOD = "6mo"  # the snapshot's realized vol; the page asks for 2y (past reports)
# One contract's open interest or volume past this is no count: the same
# bound as tastytrade's path (owner_live_chain.MAX_OPEN_INTEREST).
MAX_CONTRACTS = 10_000_000
_REGULAR = "REGULAR"


@dataclass(frozen=True)
class Quote:
    strike: float
    bid: float
    ask: float
    volume: int
    open_interest: int
    # False for an adjusted contract (after a split or merger), whose
    # deliverable isn't 100 shares; those never price an IV.
    regular: bool

    @property
    def mid(self) -> float:
        return (self.bid + self.ask) / 2


@dataclass(frozen=True)
class ExpiryQuotes:
    expiry: date
    calls: tuple[Quote, ...]
    puts: tuple[Quote, ...]


@dataclass(frozen=True)
class StockQuote:
    """The underlying's day and year, from the quote Yahoo sends with the
    option chain (no call of its own): the options page's key stats."""

    open: float | None
    day_low: float | None
    day_high: float | None
    volume: int | None  # shares traded in the quote's session
    average_volume: int | None  # Yahoo's three-month average daily volume
    year_low: float | None  # Yahoo's 52-week range, intraday
    year_high: float | None
    dividend_yield: float | None  # trailing annual, as a fraction


@dataclass(frozen=True)
class ChainFetch:
    symbol: str
    spot: float
    market_time: int  # epoch seconds of the underlying quote
    dividend_yield: float  # trailing, as a fraction; only for the forward's fallback
    expiries: tuple[date, ...]  # every expiry Yahoo lists
    chains: dict[date, ExpiryQuotes]  # the picked ones
    closes: tuple[tuple[date, float], ...]  # daily closes, oldest first
    name: str | None = None
    quote_type: str | None = None  # "EQUITY", "ETF"...
    earnings_estimated: bool = False  # Yahoo marks the next report date as an estimate
    stock: StockQuote | None = None


class SymbolNotFound(Exception):
    """Yahoo lists neither options nor prices for the symbol."""


# Which listed expiries to fetch, given all of them and the underlying's
# quote (the page reads a stock's earnings schedule before choosing).
ExpiryPicker = Callable[[tuple[date, ...], dict[str, Any]], Sequence[date]]


def _number(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return number if math.isfinite(number) else 0.0


def _count(value: Any) -> int:
    """A contract count, or 0 when Yahoo's isn't one: a negative count
    would lower a total and move max pain, and one past a bigint would fail
    the nightly totals insert."""
    number = _number(value)
    return int(number) if 0 <= number <= MAX_CONTRACTS else 0


def _quotes(frame: Any) -> tuple[Quote, ...]:
    rows = frame[["strike", "bid", "ask", "volume", "openInterest", "contractSize"]].to_numpy().tolist()
    return tuple(
        Quote(
            strike=_number(strike),
            bid=_number(bid),
            ask=_number(ask),
            volume=_count(volume),
            open_interest=_count(open_interest),
            regular=size == _REGULAR,
        )
        for strike, bid, ask, volume, open_interest, size in rows
        if _number(strike) > 0  # no strike, no option: ln(K/F) would fail later
    )


def _dividend_yield(underlying: dict[str, Any]) -> float:
    """``trailingAnnualDividendYield`` is a fraction (KO 0.0216) beside
    ``dividendYield`` in percent (2.14); a value above 1 is read as a percent,
    since a percent taken as a fraction would make the fallback forward
    100 times wrong."""
    value = _number(underlying.get("trailingAnnualDividendYield"))
    return value / 100 if value > 1 else value


# A share volume past this is no figure: SPY trades about 10^8 a day.
MAX_SHARES = 10**12


def _figure(value: Any) -> float | None:
    """A finite number from Yahoo's quote, or None: a missing field, text,
    a list, NaN and True (``float(True)`` is 1.0) aren't figures."""
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _price(value: Any) -> float | None:
    number = _figure(value)
    return number if number is not None and number > 0 else None


def _shares(value: Any) -> int | None:
    """A share volume: 0 before the open; a negative or absurd one is none."""
    number = _figure(value)
    return int(number) if number is not None and 0 <= number <= MAX_SHARES else None


def _range(low: float | None, high: float | None) -> tuple[float | None, float | None]:
    """A low and high that make a range, or neither: one alone, or the two
    upside down, would draw a range that isn't."""
    return (low, high) if low is not None and high is not None and low <= high else (None, None)


def _stock(underlying: dict[str, Any]) -> StockQuote | None:
    """The day and year from Yahoo's option quote; None when it has none of them."""
    day_low, day_high = _range(_price(underlying.get("regularMarketDayLow")), _price(underlying.get("regularMarketDayHigh")))
    year_low, year_high = _range(_price(underlying.get("fiftyTwoWeekLow")), _price(underlying.get("fiftyTwoWeekHigh")))
    raw_yield = _figure(underlying.get("trailingAnnualDividendYield"))
    stock = StockQuote(
        open=_price(underlying.get("regularMarketOpen")),
        day_low=day_low,
        day_high=day_high,
        volume=_shares(underlying.get("regularMarketVolume")),
        average_volume=_shares(underlying.get("averageDailyVolume3Month")),
        year_low=year_low,
        year_high=year_high,
        # As ``_dividend_yield`` reads it, but a missing one is none, not 0%.
        dividend_yield=None if raw_yield is None or raw_yield < 0 else (raw_yield / 100 if raw_yield > 1 else raw_yield),
    )
    return None if all(v is None for v in vars(stock).values()) else stock


def _fetch_yfinance_chain(symbol: str, pick: ExpiryPicker, history_period: str) -> ChainFetch | None:
    import yfinance  # noqa: PLC0415  -- lazy: tests swap in a fake module

    ticker = yfinance.Ticker(symbol)
    front = ticker.option_chain()
    if front.calls is None:
        # No listed options, or a symbol Yahoo doesn't know: prices tell them apart.
        prices = ticker.history(period="5d", auto_adjust=True)
        if "Close" not in prices or prices["Close"].dropna().empty:
            raise SymbolNotFound(symbol)
        return None
    underlying = front.underlying or {}
    listed = tuple(sorted(date.fromisoformat(e) for e in ticker.options))
    chains: dict[date, ExpiryQuotes] = {}
    for expiry in pick(listed, underlying):
        if expiry not in listed or expiry in chains:
            continue
        chain = front if expiry == listed[0] else ticker.option_chain(expiry.isoformat())
        if chain.calls is not None and chain.puts is not None:  # one side missing: drop the expiry
            chains[expiry] = ExpiryQuotes(expiry, _quotes(chain.calls), _quotes(chain.puts))
    history = ticker.history(period=history_period, auto_adjust=True)
    closes = tuple(
        (day, _number(close))
        for day, close in zip(history.index.date, history["Close"].tolist(), strict=False)
        if _number(close) > 0
    )
    market_time = int(_number(underlying.get("regularMarketTime")))
    # No regularMarketPrice (a halted or new listing): the last close stands
    # in, before any smile is built, so every forward check has a spot.
    price = _number(underlying.get("regularMarketPrice"))
    return ChainFetch(
        symbol=symbol,
        spot=price if price > 0 else (closes[-1][1] if closes else 0.0),
        market_time=market_time,
        dividend_yield=_dividend_yield(underlying),
        expiries=listed,
        chains=chains,
        closes=closes,
        name=underlying.get("longName") or underlying.get("shortName"),
        quote_type=underlying.get("quoteType"),
        earnings_estimated=bool(underlying.get("isEarningsDateEstimate")),
        stock=_stock(underlying),
    )


def _fetch_yfinance_expiry(symbol: str, expiry: date) -> ExpiryQuotes | None:
    import yfinance  # noqa: PLC0415

    ticker = yfinance.Ticker(symbol)
    # The list of expiries, then this one: two requests, where the front
    # chain, this one and the closes were three. The listing is checked here
    # rather than by catching yfinance's ValueError for an unlisted expiry: a
    # Yahoo error page fails to parse with a ValueError too, and that must
    # reach the caller as a failure, not read as "nothing to price".
    if expiry.isoformat() not in ticker.options:
        return None
    chain = ticker.option_chain(expiry.isoformat())
    if chain.calls is None or chain.puts is None:
        return None
    return ExpiryQuotes(expiry, _quotes(chain.calls), _quotes(chain.puts))


ChainProvider = Callable[[str, ExpiryPicker, str], "ChainFetch | None"]
ExpiryProvider = Callable[[str, date], "ExpiryQuotes | None"]
PROVIDERS: dict[str, ChainProvider] = {"yfinance": _fetch_yfinance_chain}
EXPIRY_PROVIDERS: dict[str, ExpiryProvider] = {"yfinance": _fetch_yfinance_expiry}


def fetch_chain(
    symbol: str,
    pick: ExpiryPicker,
    *,
    history_period: str = HISTORY_PERIOD,
    provider: str = "yfinance",
) -> ChainFetch | None:
    """The chains of ``symbol`` for the expiries ``pick`` chooses; None
    when the symbol lists no options; ``SymbolNotFound`` when Yahoo knows
    no such symbol. Blocking."""
    return PROVIDERS[provider](symbol, pick, history_period)


def fetch_expiry(symbol: str, expiry: date, *, provider: str = "yfinance") -> ExpiryQuotes | None:
    """``expiry``'s quotes alone, without the underlying's quote or closes;
    None when Yahoo doesn't list it or quotes only one side. Blocking."""
    return EXPIRY_PROVIDERS[provider](symbol, expiry)


# Every options fetch and computation runs on this one thread: off the
# event loop, and one Yahoo call at a time (the page and the daily run).
_OPTIONS_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="options")
_T = TypeVar("_T")


async def on_options_thread(fn: Callable[..., _T], *args: Any) -> _T:
    return await asyncio.get_running_loop().run_in_executor(_OPTIONS_EXECUTOR, fn, *args)


def _fetch_yfinance_irx() -> float | None:
    import yfinance  # noqa: PLC0415

    closes = yfinance.Ticker("^IRX").history(period="5d")["Close"].dropna().tolist()
    return float(closes[-1]) if closes else None


# Swapped in tests.
fetch_irx: Callable[[], float | None] = _fetch_yfinance_irx

_rate_cache: tuple[float, float] | None = None  # (rate, expires_at monotonic)


def clear_rate_cache() -> None:
    global _rate_cache
    _rate_cache = None


def risk_free_rate() -> tuple[float, bool]:
    """(rate, assumed): the 13-week T-bill yield from ^IRX as a fraction,
    cached for 12 hours, or ``ASSUMED_RATE`` with assumed=True when it
    can't be read. Blocking."""
    global _rate_cache
    now = time.monotonic()
    if _rate_cache is not None and _rate_cache[1] > now:
        return _rate_cache[0], False
    try:
        percent = fetch_irx()
    except Exception:
        logger.warning("could not read ^IRX; assuming a %.2f rate", ASSUMED_RATE, exc_info=True)
        percent = None
    if percent is None or not 0 <= percent < 25:
        return ASSUMED_RATE, True
    _rate_cache = (percent / 100, now + RATE_TTL_SECONDS)
    return percent / 100, False
