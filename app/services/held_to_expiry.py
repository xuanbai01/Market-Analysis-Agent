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
  option, an adjusted option, stock closed after the expiry, no close for
  the day, Yahoo unreadable; "not yet" while the expiry's session hasn't
  closed (1 pm on half days) or its close isn't out.

Yahoo: one daily history per underlying, in memory only, on this module's
thread one call at a time, under a deadline, at most ``MAX_UNDERLYINGS`` a
read. Never through the prices route, whose ingest would store a list of
every ticker traded. Logged as counts: the tickers are the owner's.
"""
from __future__ import annotations

import asyncio
import math
import re
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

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

SHARES_PER_CONTRACT = 100
# Index options settle on an index print (some on the open's), not a stock's close.
INDEX_ROOTS = frozenset({
    "SPX", "SPXW", "XSP", "NDX", "NDXP", "XND", "RUT", "RUTW", "MRUT", "VIX", "VIXW", "DJX", "OEX", "XEO",
})
MAX_UNDERLYINGS = 40
DEADLINE_SECONDS = 45.0
KEEP_SECONDS = 6 * 3600.0
# A history ending in today's bar: Yahoo may still move that bar.
KEEP_TODAY_SECONDS = 15 * 60.0
KEPT_AT_MOST = 64
CENTS = 2
SETTLE_PLACES = 4

NOT_CLOSED = "its expiry hasn't closed yet"
CLOSE_NOT_OUT = "the expiry day's close isn't out yet"
TOO_MANY = f"more underlyings than one read takes ({MAX_UNDERLYINGS})"
TOO_SLOW = "Yahoo didn't answer in time"
UNREADABLE = "Yahoo's prices for it couldn't be read"
NO_PRICES = "Yahoo has no prices for it"


@dataclass(frozen=True)
class Prices:
    """Yahoo's daily closes, adjusted for every split since and not for
    dividends, and the splits as (ex-date, ratio): 10.0 for 10-for-1."""

    closes: dict[date, float]
    splits: tuple[tuple[date, float], ...] = field(default=())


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
_kept: dict[str, tuple[float, date, Prices]] = {}  # Yahoo's ticker -> (kept until, from, prices)
_lock = asyncio.Lock()


def reset() -> None:
    """Forget what's kept (tests)."""
    global _kept, _lock
    _kept, _lock = {}, asyncio.Lock()


def _yahoo_symbol(underlying: str) -> str:
    """tastytrade's BRK/B is Yahoo's BRK-B."""
    return re.sub(r"[/.]", "-", underlying.upper())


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
    roots = set()
    for leg in _options(position):
        try:
            roots.add(parse_occ(leg.symbol).root)
        except ValueError:
            return "an option symbol that doesn't read"
        if leg.strike is None:
            return "an option without a strike"
    if roots & INDEX_ROOTS or position.underlying.upper() in INDEX_ROOTS:
        return "an index option: it settles on an index print, not a stock's close"
    if roots != {re.sub(r"[^A-Z0-9]", "", position.underlying.upper())}:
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


def _held(position: JournalPosition, expiry: date, prices: Prices, today: date) -> HeldPosition | HeldOut:
    close = prices.closes.get(expiry)
    if close is None:
        reason = CLOSE_NOT_OUT if expiry >= today else f"Yahoo has no close for {expiry.isoformat()}"
        return HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=reason)
    opened_on = position.opened_on or expiry
    settle = close * math.prod(ratio for day, ratio in prices.splits if day > opened_on)
    held = (position.open_cash or 0.0) + sum(_leg_value(leg, settle) for leg in position.legs)
    return HeldPosition(
        id=position.id, underlying=position.underlying, expiry=expiry, closed_on=position.closed_on,
        settle=round(settle, SETTLE_PLACES), realized=position.realized or 0.0, held=round(held, CENTS),
    )


def _read(symbol: str, start: date) -> Prices:
    """One history from Yahoo, logged without the ticker. Blocking."""
    with log_external_call("yfinance.history", {"purpose": "held_to_expiry"}) as call:
        try:
            prices = fetch_prices(symbol, start)
        except Exception as exc:
            raise _Unreadable(type(exc).__name__) from None
        call.record_output({"closes": len(prices.closes), "splits": len(prices.splits)})
    return prices


def _keep(symbol: str, start: date, prices: Prices, today: date) -> None:
    now = _clock()
    for stale in [s for s, (until, _, _) in _kept.items() if until <= now]:
        del _kept[stale]
    if symbol not in _kept and len(_kept) >= KEPT_AT_MOST:
        del _kept[min(_kept, key=lambda s: _kept[s][0])]
    seconds = KEEP_TODAY_SECONDS if max(prices.closes) >= today else KEEP_SECONDS
    _kept[symbol] = (now + seconds, start, prices)


async def _prices(wanted: dict[str, date], today: date) -> tuple[dict[str, Prices], dict[str, str]]:
    """Each wanted ticker's history from ``start``, kept or fetched: (found,
    reason for each that wasn't). A failure isn't kept, so the next visit
    tries again."""
    found: dict[str, Prices] = {}
    failed: dict[str, str] = {}
    deadline = _clock() + DEADLINE_SECONDS  # waiting for another read counts too
    loop = asyncio.get_running_loop()
    async with _lock:
        for symbol, start in wanted.items():
            kept = _kept.get(symbol)
            if kept is not None and kept[0] > _clock() and kept[1] <= start:
                found[symbol] = kept[2]
                continue
            left = deadline - _clock()
            if left <= 0:
                failed[symbol] = TOO_SLOW
                continue
            try:
                prices = await asyncio.wait_for(loop.run_in_executor(_EXECUTOR, _read, symbol, start), left)
            except TimeoutError:
                failed[symbol] = TOO_SLOW
                continue
            except _Unreadable:
                failed[symbol] = UNREADABLE
                continue
            if not prices.closes:
                failed[symbol] = NO_PRICES
                continue
            found[symbol] = prices
            _keep(symbol, start, prices, today)
    return found, failed


async def held_to_expiry(journal: TradeJournal, now: datetime | None = None) -> HeldToExpiry:
    """The journal's option positions closed early, each beside what holding
    it to expiry would have made; the rest not yet or left out, with why.
    Newest close first, so the underlying cap keeps the recent ones."""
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
        else:
            waiting.append((position, expiry))

    starts: dict[str, date] = {}
    for position, _ in waiting:
        symbol, opened = _yahoo_symbol(position.underlying), position.opened_on or date.max
        starts[symbol] = min(starts.get(symbol, opened), opened)
    taken = dict(list(starts.items())[:MAX_UNDERLYINGS])
    found, failed = await _prices(taken, today)

    for position, expiry in waiting:
        symbol = _yahoo_symbol(position.underlying)
        if symbol not in taken or symbol in failed:
            reason = failed.get(symbol, TOO_MANY)
            result.left_out.append(HeldOut(id=position.id, underlying=position.underlying, expiry=expiry, reason=reason))
            continue
        valued = _held(position, expiry, found[symbol], today)
        if isinstance(valued, HeldPosition):
            result.positions.append(valued)
        elif valued.reason == CLOSE_NOT_OUT:
            result.not_yet.append(valued)
        else:
            result.left_out.append(valued)
    return result
