"""
The daily IV snapshot run (ADR 0008, amended 2026-12).

A Fly machine (``scripts/snapshot_trigger.sh``) calls
``POST /v1/options/snapshots`` three times each weeknight evening, and a
GitHub Actions cron calls it too, whenever GitHub gets round to it. Each
run stores one row per ticker for the last completed session, and only
rows not stored yet: a weekend or holiday run, or a call after a good
run, writes nothing (``no_new_session``). While the market is open it
refuses (``market_open``): the day's figures aren't settled. A call
after Yahoo clears its bids (about midnight New York) stores nothing
(``no_usable_quotes``): the evening is the only chance.

``coverage`` is the alarm: which configured tickers have no row for the
last sessions whose evening is over. GitHub's workflow fails on one.

Tickers: ``OPTIONS_SNAPSHOT_SYMBOLS``, then the symbols whose options page
was opened in the last 60 days, at most 30. After the snapshots, the run
reads the whole chain of each ``OPTIONS_FULL_CHAIN_SYMBOLS`` ticker (one
Yahoo call per listed expiry) and stores its total open interest
(``option_oi_totals``) and, from the same read, each expiry's open interest
by strike near the price (``option_oi_strikes``, the walls page; the read is
``options_full_chain``): last, so the slower reads never cost a snapshot,
under the same time budget and throttle pause. A ticker is done once its
totals are stored; the strikes go in first, so a failed strikes insert
leaves the ticker to be read again. Totals are best-effort: the alarm
counts only snapshots.

One ticker's failure is its own: the others still run. Yahoo throttling
pauses the run once for 30 seconds; a second throttle defers the rest to
the trigger's next call. The run stops after 300 seconds. No database connection
is held while Yahoo is fetched, and the fetch and the math run on the
options thread, off the event loop.
"""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.observability import log_external_call
from app.core.settings import SNAPSHOT_TICKER, settings
from app.schemas.options import FailedTicker, SessionCoverage, SnapshotCoverage, SnapshotRun
from app.services import earnings_calendar, options_chain
from app.services import market_calendar as mc
from app.services import options_metrics as om
from app.services import options_snapshot_store as store
from app.services.options_chain import on_options_thread as _on_options_thread
from app.services.options_full_chain import STRIKE_BAND, ChainRows, chain_totals_one

__all__ = ["STRIKE_BAND", "ChainRows", "chain_totals_one"]  # the run's whole-chain read, kept beside it

logger = logging.getLogger(__name__)

MAX_TARGETS = 30
TRACKED_DAYS = 60
TIME_BUDGET_SECONDS = 300
RATE_LIMIT_PAUSE_SECONDS = 30
# A stored totals row is never updated, so an early call (the trigger's
# 22:00 UTC hour, 1-2 h after the close) leaves a short read to a later
# one (its 02:00 UTC hour is 5 h or more after the close), which stores
# whatever it reads with the count of expiries read: a ticker Yahoo always
# reads short still gets its row, and the page says how many expiries it
# covers. (After a 1 pm half day every call is already past this.)
KEEP_SHORT_READ_AFTER = timedelta(hours=3, minutes=30)
_SHORT_READS = frozenset({"partial", "unread"})
_SYMBOL = SNAPSHOT_TICKER  # the settings refuse a configured entry that doesn't match
_RATE_LIMIT_ERRORS = frozenset({"YFRateLimitError"})
# Only a stock has earnings; Yahoo answers a fund's calendar with a 404
# that yfinance logs as an error.
_EQUITY = "EQUITY"

_run_lock = asyncio.Lock()

# Swapped in tests.
_sleep = asyncio.sleep
_clock = time.monotonic


def _now() -> datetime:
    return datetime.now(UTC)


class SnapshotRunning(Exception):
    """Another run is in progress in this process."""


def parse_symbols(raw: str) -> list[str]:
    """Upper-cased valid tickers from a comma-separated list, in order, once each."""
    seen: dict[str, None] = {}
    for part in raw.split(","):
        symbol = part.strip().upper()
        if _SYMBOL.fullmatch(symbol):
            seen.setdefault(symbol, None)
    return list(seen)


async def targets(session: AsyncSession, now: datetime) -> list[str]:
    tracked = await store.tracked_symbols(session, now - timedelta(days=TRACKED_DAYS))
    return parse_symbols(",".join([settings.OPTIONS_SNAPSHOT_SYMBOLS, *tracked]))[:MAX_TARGETS]


def is_rate_limit(exc: BaseException) -> bool:
    return type(exc).__name__ in _RATE_LIMIT_ERRORS


def _next_report(fetched: options_chain.ChainFetch) -> date | None:
    """A stock's next report date by the rule the page shows it by
    (``earnings_calendar``, cached a day); a fund's is None and isn't asked
    for. Until 2026-12-22 this was the calendar's first upcoming date, which
    Yahoo can leave on a report already made."""
    if fetched.quote_type != _EQUITY:
        return None
    upcoming = earnings_calendar.fetch_schedule(fetched.symbol).next
    return upcoming.when.date() if upcoming is not None else None


def snapshot_one(
    symbol: str, session_date: date, quoted_at: datetime, rate: float, rate_assumed: bool
) -> tuple[str, dict[str, Any] | None]:
    """(status, row) for one ticker; the row only when status is "ok".
    Blocking: fetches from Yahoo and computes.

    The row is keyed on the session the run snapshots, not the
    underlying's last print: a thin name last traded on Thursday would
    otherwise be keyed on Thursday on a Friday run, collide with
    Thursday's row and leave Friday unwritten. The print's own date goes
    into the detail."""
    cpu_started = time.thread_time()
    with log_external_call("yfinance.options", {"symbol": symbol, "purpose": "snapshot"}) as call:
        fetched = options_chain.fetch_chain(symbol, lambda listed, _quote: om.snapshot_expiries(listed, quoted_at))
        next_earnings = _next_report(fetched) if fetched else None
        metrics = om.snapshot_metrics(fetched, quoted_at, rate, rate_assumed=rate_assumed) if fetched else None
        call.record_output({
            "status": metrics.status if metrics else "no_options",
            "expiries": len(fetched.chains) if fetched else 0,
            "cpu_ms": round((time.thread_time() - cpu_started) * 1000, 1),
        })
    if fetched is None or metrics is None:
        return "no_options", None
    if metrics.status != "ok":
        return metrics.status, None
    # fetch_chain falls back to the last close; with neither there is no
    # spot, and a $0 spot would be stored forever.
    spot = fetched.spot
    if spot <= 0:
        return "no_usable_quotes", None
    underlying_date = mc.et_date(fetched.market_time).isoformat() if fetched.market_time else None
    return "ok", {
        "symbol": symbol,
        "trade_date": session_date,
        "as_of": quoted_at,
        "method_version": om.METHOD_VERSION,
        "spot": spot,
        "rate": rate,
        "iv30": metrics.iv30,
        "iv30_extrapolated": metrics.iv30_extrapolated,
        "iv90": metrics.iv90,
        "iv90_extrapolated": metrics.iv90_extrapolated,
        "skew25": metrics.skew25,
        "rv20": metrics.rv20,
        "rv60": metrics.rv60,
        "call_open_interest": metrics.call_open_interest,
        "put_open_interest": metrics.put_open_interest,
        "call_volume": metrics.call_volume,
        "put_volume": metrics.put_volume,
        "next_earnings": next_earnings,
        "detail": {**metrics.detail, "underlying_date": underlying_date},
    }


async def _insert(session: AsyncSession, row: dict[str, Any], write: Any = None) -> bool:
    """Insert, retrying once on a connection the database dropped while
    the run was fetching (Neon drops idle ones)."""
    write = write or store.insert_snapshot
    try:
        return await write(session, row)
    except DBAPIError as exc:
        if not exc.connection_invalidated:
            raise
        await session.rollback()
        return await write(session, row)


def due_sessions(now: datetime, count: int) -> list[date]:
    """The last ``count`` sessions whose evening is over, newest first.

    A session's snapshot can only be taken in its evening: from the close
    until Yahoo clears its bids, about midnight New York, which is also
    after the trigger's last hour. From that midnight on, a session
    without its row is a day lost; before it, it may still be written."""
    day = mc.latest_completed_session(now)
    if day == now.astimezone(mc.ET).date():
        day = mc.previous_session(day)
    days = [day]
    while len(days) < count:
        days.append(mc.previous_session(days[-1]))
    return days


async def coverage(session: AsyncSession, count: int, *, now: datetime | None = None) -> SnapshotCoverage:
    """Which configured tickers have no row for each of the last ``count``
    sessions whose evening is over. A ticker counts from its first stored
    session: one added to the list has no rows before it, and those aren't
    days lost. One never stored at all is missing from every session, so a
    typo, or a run that keeps failing for it, still raises the alarm."""
    days = due_sessions(now or _now(), count)
    stored = await store.stored_by_session(session, days)
    configured = parse_symbols(settings.OPTIONS_SNAPSHOT_SYMBOLS)
    first = await store.first_sessions(session, configured)

    def lost(symbol: str, day: date) -> bool:
        return symbol not in stored.get(day, set()) and not (symbol in first and day < first[symbol])

    return SnapshotCoverage(
        configured=configured,
        sessions=[
            SessionCoverage(
                session_date=day,
                stored=len(stored.get(day, set())),
                missing=[s for s in configured if lost(s, day)],
            )
            for day in days
        ],
    )


async def run_snapshots(session: AsyncSession, *, now: datetime | None = None) -> SnapshotRun:
    if _run_lock.locked():
        raise SnapshotRunning
    async with _run_lock:
        return await _run(session, now or _now())


async def _run(session: AsyncSession, now: datetime) -> SnapshotRun:
    started = _clock()
    lists: dict[str, list[str]] = {
        k: []
        for k in ("written", "skipped", "no_options", "no_usable_quotes", "deferred", "totals_written", "totals_skipped", "totals_deferred")
    }
    failed: list[FailedTicker] = []

    def finish(status: str, session_date: Any, symbols: list[str]) -> SnapshotRun:
        stored = {*lists["written"], *lists["skipped"]}
        configured = parse_symbols(settings.OPTIONS_SNAPSHOT_SYMBOLS)
        missing = [s for s in configured if s not in stored] if session_date else []
        return SnapshotRun(
            status=status, session_date=session_date, targets=symbols, failed=failed, missing=missing,
            duration_ms=round((_clock() - started) * 1000, 1), **lists,  # type: ignore[arg-type]
        )

    if mc.market_open(now):
        return finish("market_open", None, [])
    session_date = mc.latest_completed_session(now)
    symbols = await targets(session, now)
    done = await store.stored_symbols(session, session_date)
    full_chain = parse_symbols(settings.OPTIONS_FULL_CHAIN_SYMBOLS)
    totals_done = await store.stored_totals(session, session_date) if full_chain else set()
    await session.rollback()  # no connection held while Yahoo is fetched
    lists["skipped"] = [s for s in symbols if s in done]
    pending = [s for s in symbols if s not in done]
    lists["totals_skipped"] = [s for s in full_chain if s in totals_done]
    totals_pending = [s for s in full_chain if s not in totals_done]
    if not pending and not totals_pending:
        return finish("no_new_session", session_date, symbols)

    quoted_at = mc.quote_time(now)
    rate, rate_assumed = await _on_options_thread(options_chain.risk_free_rate)
    paused, i = False, 0
    while i < len(pending):
        symbol = pending[i]
        if _clock() - started > TIME_BUDGET_SECONDS:
            lists["deferred"] = pending[i:]
            break
        try:
            status, row = await _on_options_thread(snapshot_one, symbol, session_date, quoted_at, rate, rate_assumed)
            if row is not None:
                status = "written" if await _insert(session, row) else "skipped"
        except Exception as exc:
            if is_rate_limit(exc):
                if paused:
                    lists["deferred"] = pending[i:]
                    break
                paused = True
                await _sleep(RATE_LIMIT_PAUSE_SECONDS)
                continue  # the same ticker once more
            if isinstance(exc, options_chain.SymbolNotFound):
                failed.append(FailedTicker(symbol=symbol, reason="not_found"))  # delisted or misspelt
                i += 1
                continue
            logger.exception("IV snapshot failed for %s", symbol)
            # A failed statement leaves the session needing a rollback; without
            # it every later ticker's insert would fail too.
            await session.rollback()
            failed.append(FailedTicker(symbol=symbol, reason=type(exc).__name__))
            i += 1
            continue
        lists[status].append(symbol)
        i += 1
    if not lists["deferred"]:
        keep_short = now - quoted_at >= KEEP_SHORT_READ_AFTER
        await _run_totals(session, totals_pending, session_date, quoted_at, keep_short, started, paused, lists, failed)
    else:
        lists["totals_deferred"] = totals_pending  # throttled or out of time already: a later call reads them
    return finish("ok", session_date, symbols)


async def _run_totals(
    session: AsyncSession,
    pending: list[str],
    session_date: date,
    quoted_at: datetime,
    keep_short: bool,
    started: float,
    paused: bool,
    lists: dict[str, list[str]],
    failed: list[FailedTicker],
) -> None:
    """The whole-chain reads, after the snapshots, under the run's budget
    and its one throttle pause (``paused``: already used by the snapshots).
    Each read stores its strikes, then its totals, each insert-only: the
    totals mark the ticker done, so they go in last. A short read, or one
    with no strikes row (no price, nothing after the session), waits for a
    later call unless ``keep_short``; the night call then stores what it
    has, and the ticker isn't read again that session. (Until #186's
    security review a ticker was read until both rows were in, which
    re-read a chain that could give no strikes on every call of the evening.)"""
    i = 0
    while i < len(pending):
        symbol = pending[i]
        if _clock() - started > TIME_BUDGET_SECONDS:
            lists["totals_deferred"] += pending[i:]
            break
        try:
            status, rows = await _on_options_thread(chain_totals_one, symbol, session_date, quoted_at)
            short = status in _SHORT_READS or (rows is not None and rows.strikes is None)
            if short and not keep_short:
                lists["totals_deferred"].append(symbol)  # a later call reads it again
            elif rows is None:
                failed.append(FailedTicker(symbol=symbol, reason=f"totals: {status}"))
            else:
                wrote = rows.strikes is not None and await _insert(session, rows.strikes, store.insert_strikes)
                wrote = await _insert(session, rows.totals, store.insert_totals) or wrote
                lists["totals_written" if wrote else "totals_skipped"].append(symbol)
        except Exception as exc:
            if is_rate_limit(exc):
                if paused:
                    lists["totals_deferred"] += pending[i:]
                    break
                paused = True
                await _sleep(RATE_LIMIT_PAUSE_SECONDS)
                continue
            logger.exception("whole-chain open interest failed for %s", symbol)
            await session.rollback()
            failed.append(FailedTicker(symbol=symbol, reason=f"totals: {type(exc).__name__}"))
        i += 1
