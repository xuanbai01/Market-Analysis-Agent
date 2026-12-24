"""
The watchlist screener (the front-door plan's step 5; ADR 0010's find
stage): tastytrade's market metrics for the owner's watchlist, in one call.
For each ticker: IV30 and the IV index, tastytrade's IV rank and
percentile, HV30/60/90, the one-standard-deviation move IV30 prices over
30 calendar days, and the next report's date with the days to it.

The owner's alone (ADR 0009): live, kept in memory CACHE_SECONDS for at
most MAX_KEPT watchlists, never stored, never in a prompt or the demo. The
watchlist is the owner's list of interest, so the logs count it and never
name a ticker (the client logs the query as a count too).
"""
from __future__ import annotations

import asyncio
import logging
import math
import re
import time
from collections import OrderedDict
from collections.abc import Iterable
from datetime import UTC, date, datetime
from typing import Any

from app.schemas.owner import IvMetrics, Screener, ScreenerRow
from app.services import market_calendar as mc
from app.services import tastytrade_client as tt
from app.services.owner_iv_history import DIGITS, metrics_of, tastytrade_symbol
from app.services.owner_positions import failure_reason, field_of, items_of

logger = logging.getLogger(__name__)

MAX_SYMBOLS = 40  # a watchlist, not a market scan: tastytrade's terms forbid collecting across the market
CACHE_SECONDS = 60.0  # the metrics move during a session
MAX_KEPT = 4
READ_SECONDS = 20.0
# Reads of tastytrade a minute, a kept copy not counted: new 40-ticker lists
# one after another would collect across the market all the same.
READS_PER_MINUTE = 6
REPORT_HORIZON_DAYS = 366  # a report date further out is a placeholder
MOVE_DAYS = 30  # the move IV30 prices, over calendar days as the options page counts them
REPORT_TIMES = ("BMO", "AMC")  # before the open, after the close

# A ticker as the routes take it, and tastytrade's form of one. Checked
# here too, not only by the route: a comma would be a list in the query.
_TICKER = re.compile(r"[A-Za-z][A-Za-z0-9]{0,9}(?:[.\-][A-Za-z0-9]{1,4})?")
_TT_SYMBOL = re.compile(r"[A-Z][A-Z0-9]{0,9}(?:/[A-Z0-9]{1,4})?")


class ScreenerUnavailable(Exception):
    """tastytrade didn't answer, or isn't set up; the reason is safe to show."""


class ScreenerBusy(Exception):
    """READS_PER_MINUTE reads of tastytrade already this minute."""


class BadWatchlist(Exception):
    """The list isn't up to MAX_SYMBOLS tickers. Not a ValueError, so a
    server fault (a pydantic error is one) can't pass as the caller's."""


def _now() -> datetime:
    return datetime.now(UTC)


def _clock() -> float:
    return time.monotonic()


# A watchlist (tastytrade's forms, sorted) → when it was read (the clock's
# and the wall's), and each ticker's row.
_kept: OrderedDict[tuple[str, ...], tuple[float, datetime, dict[str, ScreenerRow]]] = OrderedDict()
_reads: list[float] = []  # the clock at each read of tastytrade, the last minute's
_lock = asyncio.Lock()


def reset() -> None:
    """Tests only."""
    _kept.clear()
    _reads.clear()


def watchlist(raw: str) -> list[str]:
    """The tickers in a comma-separated list, upper case, each once, in
    order. ``BadWatchlist`` for an empty entry, one that isn't a ticker, or
    more than MAX_SYMBOLS."""
    entries = [part.strip() for part in raw.split(",")]
    if not raw.strip() or any(not e or not _TICKER.fullmatch(e) for e in entries):
        raise BadWatchlist("symbols must be tickers, separated by commas")
    unique = _once(e.upper() for e in entries)
    if len(unique) > MAX_SYMBOLS:
        raise BadWatchlist(f"at most {MAX_SYMBOLS} tickers at a time")
    return unique


def _once(symbols: Iterable[str]) -> list[str]:
    """Each ticker once, the first form asked: BRK-B and BRK.B are one."""
    seen: dict[str, str] = {}
    for symbol in symbols:
        seen.setdefault(tastytrade_symbol(symbol), symbol)
    return list(seen.values())


def _report(item: dict[str, Any], today: date) -> tuple[date | None, str | None, bool | None]:
    """(the next report's date, its time of day, whether it's an estimate);
    none of them when tastytrade sends no date from today to a year ahead."""
    earnings = field_of(item, "earnings")
    raw = field_of(earnings, "expected-report-date") if isinstance(earnings, dict) else None
    try:
        day = date.fromisoformat(raw) if isinstance(raw, str) else None
    except ValueError:
        day = None
    if day is None or not 0 <= (day - today).days <= REPORT_HORIZON_DAYS or not isinstance(earnings, dict):
        return None, None, None
    when = field_of(earnings, "time-of-day")
    estimated = field_of(earnings, "estimated")
    # tastytrade's boolean, or unknown: a missing flag isn't "confirmed".
    return day, when if when in REPORT_TIMES else None, estimated if isinstance(estimated, bool) else None


def _move(metrics: IvMetrics) -> float | None:
    return None if metrics.iv30 is None else round(metrics.iv30 * math.sqrt(MOVE_DAYS / 365), DIGITS)


def _row(item: dict[str, Any], symbol: str, today: date) -> ScreenerRow:
    metrics = metrics_of(item)
    day, when, estimated = _report(item, today)
    return ScreenerRow(
        symbol=symbol,
        metrics=metrics,
        expected_move_30d=_move(metrics),
        next_report=day,
        report_time=when,  # type: ignore[arg-type]  # one of REPORT_TIMES or None
        report_estimated=estimated,
        days_to_report=(day - today).days if day else None,
    )


async def _read(wanted: list[str]) -> dict[str, ScreenerRow]:
    """Each ticker's row by tastytrade's form, from one metrics call."""
    try:
        payload = await tt.get("/market-metrics", {"symbols": ",".join(wanted)}, op="market_metrics")
    except tt.TastytradeNotFound:
        payload = None  # none of them has metrics: each is listed as missing
    today = _now().astimezone(mc.ET).date()
    rows: dict[str, ScreenerRow] = {}
    for item in items_of(payload):
        echoed = field_of(item, "symbol")
        key = tastytrade_symbol(echoed) if isinstance(echoed, str) else None
        if key in wanted and key not in rows:
            rows[key] = _row(item, key, today)
    return rows


def _forget_expired() -> None:
    now = _clock()
    for old in [k for k, (at, _, _) in _kept.items() if now - at >= CACHE_SECONDS]:
        del _kept[old]
    _reads[:] = [at for at in _reads if now - at < 60]


async def screen(symbols: list[str]) -> Screener:
    """The watchlist's metrics, at most CACHE_SECONDS old, in the order
    asked. ``BadWatchlist`` for a list that isn't tickers, ``ScreenerBusy``
    past READS_PER_MINUTE, ``ScreenerUnavailable`` with the reason when
    tastytrade fails."""
    if not tt.is_configured():
        raise ScreenerUnavailable("tastytrade isn't set up on the server")
    asked = _once(s.upper() for s in symbols)
    forms = [tastytrade_symbol(s) for s in asked]
    if not asked or len(asked) > MAX_SYMBOLS or not all(_TT_SYMBOL.fullmatch(f) for f in forms):
        raise BadWatchlist(f"symbols must be up to {MAX_SYMBOLS} tickers")
    key = tuple(sorted(forms))
    _forget_expired()
    try:
        async with asyncio.timeout(READ_SECONDS), _lock:
            kept = _kept.get(key)
            if kept is not None and _clock() - kept[0] < CACHE_SECONDS:
                _, read_at, rows = kept
            else:
                if len(_reads) >= READS_PER_MINUTE:
                    raise ScreenerBusy(f"tastytrade was read {READS_PER_MINUTE} times in the last minute; try again shortly")
                _reads.append(_clock())
                rows = await _read(list(key))
                read_at = _now()
                _kept[key] = (_clock(), read_at, rows)
                _kept.move_to_end(key)
                while len(_kept) > MAX_KEPT:
                    _kept.popitem(last=False)
    except TimeoutError as exc:
        logger.warning("owner screener: gave up after %.0f s", READ_SECONDS)
        raise ScreenerUnavailable(failure_reason(exc)) from exc
    except tt.TastytradeUnavailable as exc:
        raise ScreenerUnavailable(failure_reason(exc)) from exc
    found = [rows[f].model_copy(update={"symbol": s}) for s, f in zip(asked, forms, strict=True) if f in rows]
    missing = [s for s, f in zip(asked, forms, strict=True) if f not in rows]
    logger.info("owner screener: %d asked, %d read, %d missing", len(asked), len(found), len(missing))
    return Screener(as_of=read_at, rows=found, missing=missing)  # when tastytrade was read
