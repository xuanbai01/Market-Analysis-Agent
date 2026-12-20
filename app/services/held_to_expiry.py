"""Held to expiry (the Journal, 2026-12-20): what each option position the
owner closed early would have made held to its expiry, beside what it made.

From the journal's positions (``trade_journal``) and the underlying's close
on the expiry day (Yahoo's daily history). Arithmetic on facts: computed on
each visit, never stored, never in a prompt.

- **Which positions:** closed in full by trades, with a computed P&L. One
  that reached its expiry, or was assigned or exercised, was held already
  and isn't listed.
- **The figure:** the opening cash (its fees in) plus each leg's value at
  the expiry day's close: an option's intrinsic value on 100 shares, a
  stock leg's shares at the close. No fee at expiry is assumed, and an
  option in the money counts as settled for cash at the close.
- **The close in the position's terms:** Yahoo's close is adjusted for
  every split since, so it's multiplied back by the splits after the
  position opened. That holds whether the split came before the expiry or
  after it: an option open through a split is adjusted to the same value.
- **Not compared, with the reason:** legs on different expiries, an index
  option, an adjusted option, an underlying that isn't a ticker, stock
  closed after the expiry, no close for the day, Yahoo failing; "not yet"
  while the expiry's session hasn't closed (1 pm on half days) or its close
  isn't out.

Yahoo: one daily history per underlying, from 1 January of the year it was
first traded (not the day: Yahoo needn't learn when each trade began). Kept
in memory 6 hours; reused only when it holds every close the read needs,
each read after that session closed, so an intraday bar never passes for a
close and a close Yahoo posts later is read again. A failure is kept 15
minutes, and a rate limit stops every read for 15. A close counts from 30
minutes after the bell, once Yahoo has replaced the last trade with it. On this module's thread, one call
at a time, under a deadline, at most ``MAX_FETCHES`` a read (kept ones
don't count, so a long history fills in over a few visits). Never through
the prices route, whose ingest would store a list of every ticker traded.
yfinance itself keeps a ticker-to-timezone file on the machine's disk, as
for every Yahoo call. Logged as counts: the tickers are the owner's
(yfinance's own log lines are masked, ``app.core.logging``).
"""
from __future__ import annotations

import asyncio
import logging
import math
import re
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from app.core.observability import log_external_call
from app.schemas.owner import (
    HeldOut,
    HeldPosition,
    HeldToExpiry,
    JournalLeg,
    JournalPosition,
    TradeJournal,
)
from app.services import market_calendar as mc
from app.services.owner_positions import parse_occ

logger = logging.getLogger(__name__)

SHARES_PER_CONTRACT = 100
# Index options settle on an index print (some on the open's), not a stock's close.
INDEX_ROOTS = frozenset({
    "SPX", "SPXW", "XSP", "NDX", "NDXP", "XND", "RUT", "RUTW", "MRUT", "VIX", "VIXW", "DJX", "OEX", "XEO",
})
# tastytrade's form of a ticker (NVDA, BRK/B): nothing else is sent to Yahoo.
_TICKER = re.compile(r"[A-Z][A-Z0-9]{0,9}(?:[./-][A-Z0-9]{1,4})?")
MAX_FETCHES = 40
DEADLINE_SECONDS = 45.0
KEEP_SECONDS = 6 * 3600.0
FAILED_KEEP_SECONDS = 15 * 60.0
KEPT_AT_MOST = 64
CENTS = 2
SETTLE_PLACES = 4
RATE_LIMITED = "YFRateLimitError"
# Right after the bell Yahoo's daily bar holds the last trade; the closing
# auction's price replaces it a few minutes later.
CLOSE_POSTED = timedelta(minutes=30)

NOT_CLOSED = "its expiry hasn't closed yet"
CLOSE_NOT_OUT = "the expiry day's close isn't out yet"
NOT_A_TICKER = "its underlying isn't a ticker Yahoo can be asked about"
NOT_A_PRICE = "Yahoo's close for it isn't a price"
TOO_MANY = f"more underlyings than one read fetches ({MAX_FETCHES}): the next visit takes the rest"
TOO_SLOW = "Yahoo didn't answer in time"
THROTTLED = "Yahoo is limiting requests: try again later"
UNREADABLE = "Yahoo's prices for it couldn't be read"
NO_PRICES = "Yahoo sent no prices for it"


@dataclass(frozen=True)
class Prices:
    """Yahoo's daily closes, adjusted for every split since and not for
    dividends, and the splits as (ex-date, ratio): 10.0 for 10-for-1."""

    closes: dict[date, float]
    splits: tuple[tuple[date, float], ...] = field(default=())


@dataclass(frozen=True)
class _Kept:
    until: float  # monotonic
    start: date
    fetched_at: datetime
    prices: Prices | None  # None: a failure, kept briefly
    reason: str | None = None


class _Unreadable(Exception):
    """Yahoo failed: carries the error's class only, never its message (which
    can name the ticker)."""


def _number(value: object) -> float | None:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) and number > 0 else None


def _fetch_yahoo(symbol: str, start: date) -> Prices:
    import yfinance  # noqa: PLC0415  (lazy: tests swap in a fake)

    frame = yfinance.Ticker(symbol).history(start=start.isoformat(), interval="1d", auto_adjust=False, actions=True)
    if frame is None or frame.empty or "Close" not in frame:
        return Prices(closes={})
    closes = {ts.date(): close for ts, raw in frame["Close"].items() if (close := _number(raw)) is not None}
    splits: tuple[tuple[date, float], ...] = ()
    if "Stock Splits" in frame:
        splits = tuple((ts.date(), ratio) for ts, raw in frame["Stock Splits"].items() if (ratio := _number(raw)) is not None)
    return Prices(closes=closes, splits=splits)


# Swapped in tests.
fetch_prices: Callable[[str, date], Prices] = _fetch_yahoo


def _clock() -> float:
    return time.monotonic()


_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="held-to-expiry")
_kept: dict[str, _Kept] = {}  # by Yahoo's ticker
_lock = asyncio.Lock()
_paused_until = 0.0  # after a rate limit, no Yahoo call until then (monotonic)


def reset() -> None:
    """Forget what's kept (tests)."""
    global _kept, _lock, _paused_until
    _kept, _lock, _paused_until = {}, asyncio.Lock(), 0.0


def _yahoo_symbol(underlying: str) -> str:
    """tastytrade's BRK/B is Yahoo's BRK-B."""
    return re.sub(r"[/.]", "-", underlying)


def _options(position: JournalPosition) -> list[JournalLeg]:
    return [leg for leg in position.legs if leg.kind != "stock"]


def _closed_early(position: JournalPosition) -> bool:
    return position.status == "closed" and position.ended_by == "closed" and bool(_options(position))


def _expiry(position: JournalPosition) -> date | None:
    expiries = {leg.expiry for leg in _options(position)}
    return expiries.pop() if len(expiries) == 1 else None


def _unvalued(position: JournalPosition) -> str | None:
    """Why the position can't be valued at its expiry, or None."""
    if position.realized is None or position.open_cash is None or position.opened_on is None:
        return "its P&L isn't computed"
    expiry = _expiry(position)
    if expiry is None:
        return "its legs expire on different dates: the later legs' value would need a past IV"
    if not _TICKER.fullmatch(position.underlying):
        return NOT_A_TICKER
    roots = set()
    for leg in _options(position):
        try:
            roots.add(parse_occ(leg.symbol).root)
        except ValueError:
            return "an option symbol that doesn't read"
        if leg.strike is None:
            return "an option without a strike"
    if roots & INDEX_ROOTS or position.underlying in INDEX_ROOTS:
        return "an index option: it settles on an index print, not a stock's close"
    if roots != {re.sub(r"[^A-Z0-9]", "", position.underlying)}:
        return "an adjusted option: after a corporate action its deliverable isn't 100 shares"
    if position.closed_on is not None and position.closed_on > expiry:
        return "its stock was closed after its expiry"
    return None


def _leg_value(leg: JournalLeg, settle: float) -> float:
    if leg.kind == "stock":
        return leg.quantity * settle
    strike = leg.strike or 0.0
    intrinsic = max(settle - strike, 0.0) if leg.kind == "call" else max(strike - settle, 0.0)
    return leg.quantity * SHARES_PER_CONTRACT * intrinsic


def _posted(day: date) -> datetime:
    """When Yahoo's bar for ``day`` holds the official close."""
    return mc.session_close(day) + CLOSE_POSTED


def _close(kept: _Kept, day: date) -> float | None:
    """The close for ``day``, if the history was read once Yahoo had posted
    it: before, the last bar is an intraday price or the last trade."""
    if kept.prices is None or kept.fetched_at < _posted(day):
        return None
    return kept.prices.closes.get(day)


def _held(position: JournalPosition, expiry: date, kept: _Kept, today: date) -> HeldPosition | HeldOut:
    close = _close(kept, expiry)
    if close is None or kept.prices is None:
        reason = CLOSE_NOT_OUT if expiry >= today else f"Yahoo has no close for {expiry.isoformat()}"
        return HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=reason)
    opened_on = position.opened_on or expiry
    settle = close * math.prod(ratio for day, ratio in kept.prices.splits if day > opened_on)
    held = (position.open_cash or 0.0) + sum(_leg_value(leg, settle) for leg in position.legs)
    if not (math.isfinite(settle) and math.isfinite(held)):
        return HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=NOT_A_PRICE)
    return HeldPosition(
        id=position.id, underlying=position.underlying, expiry=expiry, closed_on=position.closed_on,
        settle=round(settle, SETTLE_PLACES), realized=position.realized or 0.0, held=round(held, CENTS),
    )


def _usable(kept: _Kept | None, start: date, needs: set[date]) -> bool:
    """Whether a kept history (or failure) answers this read: not expired,
    reaching back far enough, and holding every close needed, each read
    after its session closed. A needed day Yahoo skipped before the last bar
    is a gap, not a reason to ask again."""
    if kept is None or kept.until <= _clock() or kept.start > start:
        return False
    if kept.prices is None:
        return True
    last = max(kept.prices.closes)
    return all(_close(kept, day) is not None or day < last for day in needs)


def _read(symbol: str, start: date) -> Prices:
    """One history from Yahoo, logged without the ticker. Blocking."""
    with log_external_call("yfinance.history", {"purpose": "held_to_expiry"}) as call:
        try:
            prices = fetch_prices(symbol, start)
        except Exception as exc:
            raise _Unreadable(type(exc).__name__) from None
        call.record_output({"closes": len(prices.closes), "splits": len(prices.splits)})
    return prices


def _keep(symbol: str, kept: _Kept) -> None:
    now = _clock()
    for stale in [s for s, k in _kept.items() if k.until <= now]:
        del _kept[stale]
    if symbol not in _kept and len(_kept) >= KEPT_AT_MOST:
        del _kept[min(_kept, key=lambda s: _kept[s].until)]
    _kept[symbol] = kept


async def _histories(
    wanted: dict[str, tuple[date, set[date]]], now: datetime
) -> tuple[dict[str, _Kept], dict[str, str], dict[str, int]]:
    """Each wanted ticker's history from its start, kept or fetched: (found,
    the reason for each that wasn't, counts for the log)."""
    global _paused_until
    found: dict[str, _Kept] = {}
    failed: dict[str, str] = {}
    counts = {"kept": 0, "fetched": 0, "failed": 0, "deferred": 0}
    deadline = _clock() + DEADLINE_SECONDS  # waiting for another read counts too
    loop = asyncio.get_running_loop()
    stop: str | None = None  # once Yahoo throttles or the time is up, the rest wait
    async with _lock:
        for symbol, (start, needs) in wanted.items():
            kept = _kept.get(symbol)
            if kept is not None and _usable(kept, start, needs):
                counts["kept"] += 1
                if kept.prices is None:
                    failed[symbol] = kept.reason or UNREADABLE
                else:
                    found[symbol] = kept
                continue
            left = deadline - _clock()
            if stop is None and _clock() < _paused_until:
                stop = THROTTLED
            reason = stop or (TOO_MANY if counts["fetched"] + counts["failed"] >= MAX_FETCHES else None)
            if reason is None and left <= 0:
                reason = stop = TOO_SLOW
            if reason is not None:
                failed[symbol] = reason
                counts["deferred"] += 1
                continue
            prices: Prices | None = None
            try:
                prices = await asyncio.wait_for(loop.run_in_executor(_EXECUTOR, _read, symbol, start), left)
            except TimeoutError:
                failed[symbol] = stop = TOO_SLOW
                counts["failed"] += 1
                continue
            except _Unreadable as exc:
                reason = THROTTLED if exc.args[:1] == (RATE_LIMITED,) else UNREADABLE
                if reason == THROTTLED:  # every read pauses, not just this one
                    stop = THROTTLED
                    _paused_until = _clock() + FAILED_KEEP_SECONDS
            if prices is None or not prices.closes:
                failed[symbol] = reason or NO_PRICES
                counts["failed"] += 1
                _keep(symbol, _Kept(_clock() + FAILED_KEEP_SECONDS, start, now, None, failed[symbol]))
                continue
            counts["fetched"] += 1
            found[symbol] = _Kept(_clock() + KEEP_SECONDS, start, now, prices)
            _keep(symbol, found[symbol])
    return found, failed, counts


async def held_to_expiry(journal: TradeJournal, now: datetime | None = None) -> HeldToExpiry:
    """The journal's option positions closed early, each beside what holding
    it to expiry would have made; the rest not yet or left out, with why.
    Newest close first, so a read's fetches go to the recent ones."""
    now = now or datetime.now(UTC)
    today = now.astimezone(mc.ET).date()
    result = HeldToExpiry()
    waiting: list[tuple[JournalPosition, date]] = []
    early = sorted((p for p in journal.positions if _closed_early(p)), key=lambda p: p.closed_on or date.min, reverse=True)
    for position in early:
        reason = _unvalued(position)
        expiry = _expiry(position)
        if reason is not None or expiry is None:
            result.left_out.append(HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=reason or ""))
        elif now < mc.session_close(expiry):
            result.not_yet.append(HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=NOT_CLOSED))
        elif now < _posted(expiry):
            result.not_yet.append(HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=CLOSE_NOT_OUT))
        else:
            waiting.append((position, expiry))

    wanted: dict[str, tuple[date, set[date]]] = {}
    for position, expiry in waiting:
        symbol = _yahoo_symbol(position.underlying)
        opened = position.opened_on or expiry
        start, needs = wanted.get(symbol, (date(opened.year, 1, 1), set()))
        wanted[symbol] = (min(start, date(opened.year, 1, 1)), needs | {expiry})
    found, failed, counts = await _histories(wanted, now)

    for position, expiry in waiting:
        symbol = _yahoo_symbol(position.underlying)
        if symbol in failed:
            result.left_out.append(HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=failed[symbol]))
            continue
        valued = _held(position, expiry, found[symbol], today)
        if isinstance(valued, HeldPosition):
            result.positions.append(valued)
        elif valued.reason == CLOSE_NOT_OUT:
            result.not_yet.append(valued)
        else:
            result.left_out.append(valued)
    logger.info(
        "held to expiry: %d valued, %d not yet, %d left out; histories %d kept, %d fetched, %d failed, %d deferred",
        len(result.positions), len(result.not_yet), len(result.left_out),
        counts["kept"], counts["fetched"], counts["failed"], counts["deferred"],
    )
    return result
