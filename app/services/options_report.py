"""
The options page's service (ADR 0008): ``GET /v1/options/{symbol}`` and
``/chain/{expiry}``.

One build reads a stock's earnings schedule (cached a day), then the
chains of the expiries ``options_analysis.report_expiries`` picks and two
years of closes, and computes everything on the options thread. The
stored IV30 history and recording the view come after, on the event loop,
so no database connection is held while Yahoo is fetched.

Cached in memory for 15 minutes (Yahoo's quotes are about 15 minutes old
anyway), six hours for a symbol with no options, at most 30 symbols. A
failed rebuild serves the copy from before; with none, it raises (the
route answers 503). Concurrent requests for a symbol share one build.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime
from typing import Any, Literal, TypedDict

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.observability import log_external_call
from app.schemas.options import (
    EarningsBlock,
    ExpiryChain,
    ExpirySummary,
    OpenInterestTotal,
    OptionsReport,
    StockStats,
)
from app.services import earnings_calendar, options_chain
from app.services import market_calendar as mc
from app.services import options_analysis as oa
from app.services import options_metrics as om
from app.services import options_snapshot_store as store
from app.services.earnings_calendar import Schedule, reaction_sessions
from app.services.options_chain import ChainFetch, SymbolNotFound
from app.services.options_earnings import event_move, past_moves
from app.services.options_metrics import Smile

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 15 * 60
NO_OPTIONS_TTL_SECONDS = 6 * 3600
CACHE_SIZE = 30
HISTORY_PERIOD = "2y"  # past earnings moves
# After a failed rebuild the stale copy is served this long before Yahoo
# is asked again, so an outage isn't a dozen calls per request.
RETRY_AFTER_FAILURE_SECONDS = 120
_EQUITY = "EQUITY"

# Swapped in tests.
_clock = time.monotonic


def _now() -> datetime:
    return datetime.now(UTC)


class ExpiryNotListed(Exception):
    """Yahoo doesn't list that expiry for the symbol."""


class NoUsableQuotes(Exception):
    """The expiry has no two-sided quotes to price."""


class _Parts(TypedDict):
    """The report's fields worked out in the build: every ``OptionsReport``
    field but the stored history, the claims and ``generated_at``, which
    ``_assemble`` adds on the event loop."""

    symbol: str
    name: str | None
    status: Literal["ok", "no_options", "no_usable_quotes"]
    spot: float | None
    stock: StockStats | None
    previous_close: float | None
    quoted_at: datetime
    at_close: bool
    rate: float
    rate_assumed: bool
    iv30: float | None
    iv30_extrapolated: bool
    iv90: float | None
    skew25: float | None
    rv20: float | None
    rv60: float | None
    put_call_open_interest: float | None
    put_call_volume: float | None
    expiries: list[ExpirySummary]
    listed_expiries: list[date]
    chain: ExpiryChain | None
    earnings: EarningsBlock | None


@dataclass(frozen=True)
class _Batch:
    """Expiries read together at one quote time (the macro route): their
    smiles only, not their quotes, kept with the build."""

    quoted_at: datetime
    smiles: dict[date, Smile]


@dataclass
class _Built:
    symbol: str
    fetched: ChainFetch | None
    smiles: dict[date, Smile]
    parts: _Parts
    unusable: set[date] = field(default_factory=set)  # expiries read with nothing to price
    batch: _Batch | None = None  # the macro route's expiries, read together once
    batch_failed_at: float | None = None  # the clock when a batch last failed


@dataclass
class _Entry:
    report: OptionsReport
    built: _Built
    expires_at: float
    # Whether nothing is left to record: a build for the positions page
    # records no view, and a report with no usable options never needs one.
    tracked: bool = True


_cache: OrderedDict[str, _Entry] = OrderedDict()
_locks: dict[str, asyncio.Lock] = {}


def clear_cache() -> None:
    _cache.clear()
    _locks.clear()


def _fresh(symbol: str) -> _Entry | None:
    entry = _cache.get(symbol)
    return entry if entry is not None and entry.expires_at > _clock() else None


def is_fresh(symbol: str) -> bool:
    return _fresh(symbol) is not None


def cached_underlying(symbol: str) -> tuple[float, float] | None:
    """(price, dividend yield) from the cached build, stale or not, without
    asking Yahoo; None when nothing is cached. The live chain uses them."""
    entry = _cache.get(symbol)
    fetched = entry.built.fetched if entry is not None else None
    return None if fetched is None else (fetched.spot, fetched.dividend_yield)


def has_chain(symbol: str, expiry: date) -> bool:
    """Whether ``/chain/{expiry}`` can answer without asking Yahoo."""
    entry = _fresh(symbol)
    return entry is not None and (expiry in entry.built.smiles or expiry in entry.built.unusable)


def _remember(symbol: str, entry: _Entry) -> None:
    _cache[symbol] = entry
    _cache.move_to_end(symbol)
    while len(_cache) > CACHE_SIZE:
        old, _ = _cache.popitem(last=False)
        lock = _locks.get(old)
        if lock is not None and not lock.locked():
            del _locks[old]


def _parts(
    symbol: str,
    fetched: ChainFetch | None,
    smiles: list[Smile],
    schedule: Schedule | None,
    reaction: tuple[date, date] | None,
    quoted_at: datetime,
    rate: float,
    rate_assumed: bool,
) -> _Parts:
    empty: _Parts = {
        "symbol": symbol, "name": None, "status": "no_options", "spot": None, "stock": None, "previous_close": None,
        "quoted_at": quoted_at,
        "at_close": mc.is_close(quoted_at),
        "rate": rate, "rate_assumed": rate_assumed, "iv30": None, "iv30_extrapolated": False, "iv90": None,
        "skew25": None, "rv20": None, "rv60": None, "put_call_open_interest": None, "put_call_volume": None,
        "expiries": [], "listed_expiries": [], "chain": None, "earnings": None,
    }
    if fetched is None:
        return empty
    spot = fetched.spot if fetched.spot > 0 else None
    metrics = om.snapshot_metrics(fetched, quoted_at, rate, rate_assumed=rate_assumed, smiles=smiles, detail=False)
    default = oa.default_smile(smiles)
    put_call_oi, put_call_volume = oa.put_call_ratios(fetched.chains.values())
    earnings = None
    if schedule is not None:
        event = event_move(smiles, quoted_at, reaction, estimated=fetched.earnings_estimated)
        past = past_moves(schedule.past, om.completed_closes(fetched.closes, quoted_at))
        earnings = oa.earnings_block(schedule, event, past, spot, estimated=fetched.earnings_estimated)
    return {
        **empty,
        "name": fetched.name,
        "status": "ok" if smiles else "no_usable_quotes",
        "spot": spot,
        "stock": StockStats(**asdict(fetched.stock)) if fetched.stock else None,
        "previous_close": om.previous_close(fetched.closes, quoted_at),
        "iv30": metrics.iv30,
        "iv30_extrapolated": metrics.iv30_extrapolated,
        "iv90": metrics.iv90,
        "skew25": metrics.skew25,
        "rv20": metrics.rv20,
        "rv60": metrics.rv60,
        "put_call_open_interest": put_call_oi,
        "put_call_volume": put_call_volume,
        "expiries": [
            oa.expiry_summary(fetched.chains[s.expiry], s, oa.upcoming(reaction, quoted_at), quoted_at) for s in smiles
        ],
        "listed_expiries": list(fetched.expiries),
        "chain": oa.expiry_chain(fetched.chains[default.expiry], default, spot) if default else None,
        "earnings": earnings,
    }


def build(symbol: str, now: datetime) -> _Built:
    """Fetch and compute everything but the stored history. Blocking."""
    quoted_at = mc.quote_time(now)
    rate, rate_assumed = options_chain.risk_free_rate()
    found: dict[str, Any] = {"schedule": None, "reaction": None}

    def pick(listed: tuple[date, ...], quote: dict[str, Any]) -> list[date]:
        if quote.get("quoteType") == _EQUITY:  # a fund has no earnings
            schedule = earnings_calendar.fetch_schedule(symbol)
            found["schedule"] = schedule
            if schedule.next is not None:
                found["reaction"] = reaction_sessions(schedule.next.when.date(), schedule.next.timing)
        return oa.report_expiries(listed, quoted_at, oa.upcoming(found["reaction"], quoted_at))

    cpu_started = time.thread_time()
    not_found = False
    with log_external_call("yfinance.options", {"symbol": symbol, "purpose": "page"}) as call:
        try:
            fetched = options_chain.fetch_chain(symbol, pick, history_period=HISTORY_PERIOD)
        except SymbolNotFound:
            # An ordinary 404: logged as an outcome, not an error with a traceback.
            call.record_output({"status": "not_found"})
            not_found = True
        else:
            smiles = om.chain_smiles(fetched, quoted_at, rate) if fetched else []
            parts = _parts(symbol, fetched, smiles, found["schedule"], found["reaction"], quoted_at, rate, rate_assumed)
            call.record_output({
                "status": parts["status"],
                "expiries": len(fetched.chains) if fetched else 0,
                "cpu_ms": round((time.thread_time() - cpu_started) * 1000, 1),
            })
    if not_found:
        raise SymbolNotFound(symbol)
    return _Built(symbol, fetched, {s.expiry: s for s in smiles}, parts)


async def _assemble(session: AsyncSession, built: _Built, now: datetime, track: bool) -> OptionsReport:
    parts = built.parts
    usable = parts["status"] == "ok"
    points: list[tuple[date, float]] = []
    totals: list[OpenInterestTotal] = []
    if usable:
        # The build cost a dozen Yahoo calls: a database hiccup costs only
        # the history and the record of the view, not the report.
        try:
            points = await store.iv30_history(session, built.symbol, om.METHOD_VERSION)
            totals = [
                OpenInterestTotal(
                    date=t.trade_date, call=t.call_open_interest, put=t.put_open_interest,
                    call_volume=t.call_volume, put_volume=t.put_volume, expiries=t.expiries, listed=t.listed,
                )
                for t in await store.open_interest_history(session, built.symbol)
            ]
            if track:  # the positions page reads its holdings' reports without recording them
                await store.touch_tracked(session, built.symbol, now)
        except Exception:
            logger.exception("options history for %s unavailable; serving the report without it", built.symbol)
    history = oa.iv_history(points, parts["iv30"])
    chain = parts["chain"]
    default = next((e for e in parts["expiries"] if chain is not None and e.expiry == chain.expiry), None)
    claims = oa.claims(
        iv30=parts["iv30"], iv90=parts["iv90"], rv20=parts["rv20"], rv60=parts["rv60"], skew25=parts["skew25"],
        default=default, put_call_oi=parts["put_call_open_interest"], earnings=parts["earnings"],
        history=history, at=now,
    )
    return OptionsReport(**parts, history=history, open_interest_history=totals, claims=claims, generated_at=now)


async def _record_view(session: AsyncSession, symbol: str, now: datetime, entry: _Entry) -> None:
    """A view served from a copy the positions page built untracked: recorded
    now, so that page can't swallow the options page's view."""
    try:
        await store.touch_tracked(session, symbol, now)
        entry.tracked = True
    except Exception:
        logger.exception("options view for %s not recorded", symbol)


async def get_report(
    session: AsyncSession, symbol: str, *, now: datetime | None = None, track: bool = True
) -> OptionsReport:
    """``symbol``'s report, built or from the cache. A build records the view
    (the daily run then snapshots the symbol) unless ``track`` is False: the
    positions page reads every underlying the owner holds, and recording
    those would store a list of the holdings."""
    return (await _entry_for(session, symbol, now=now, track=track)).report


async def _entry_for(session: AsyncSession, symbol: str, *, now: datetime | None, track: bool) -> _Entry:
    """The cache entry ``get_report`` serves: its report and the build behind
    it, so a caller reads that build rather than ``_cache`` again after an
    await that may have evicted or replaced it."""
    entry = _fresh(symbol)
    if entry is not None:
        return await _served(session, symbol, now, track, entry)
    lock = _locks.setdefault(symbol, asyncio.Lock())
    try:
        async with lock:
            return await _get_report_locked(session, symbol, now, track)
    finally:
        if symbol not in _cache and not lock.locked():
            _locks.pop(symbol, None)  # a symbol that failed leaves no lock behind


async def _served(
    session: AsyncSession, symbol: str, now: datetime | None, track: bool, entry: _Entry
) -> _Entry:
    """The cached copy, recording the view if its build didn't."""
    if track and not entry.tracked:
        await _record_view(session, symbol, now or _now(), entry)
    return entry


async def _get_report_locked(session: AsyncSession, symbol: str, now: datetime | None, track: bool) -> _Entry:
    entry = _fresh(symbol)
    if entry is not None:  # built while this request waited
        return await _served(session, symbol, now, track, entry)
    now = now or _now()
    try:
        built = await options_chain.on_options_thread(build, symbol, now)
    except SymbolNotFound:
        raise
    except Exception:
        stale = _cache.get(symbol)
        if stale is None:
            raise
        logger.exception("options for %s failed; serving the copy from before", symbol)
        stale.expires_at = _clock() + RETRY_AFTER_FAILURE_SECONDS
        return await _served(session, symbol, now, track, stale)
    report = await _assemble(session, built, now, track)
    ttl = NO_OPTIONS_TTL_SECONDS if report.status == "no_options" else CACHE_TTL_SECONDS
    # A report with no usable options records no view, whoever asks.
    entry = _Entry(report, built, _clock() + ttl, tracked=track or report.status != "ok")
    _remember(symbol, entry)
    return entry


def _fetch_expiry(symbol: str, expiry: date, built: _Built) -> Smile:
    """Read one more listed expiry into the cached build: its quotes alone,
    priced on the build's spot and rate. Blocking."""
    quoted_at = built.parts["quoted_at"]
    with log_external_call("yfinance.options", {"symbol": symbol, "purpose": "expiry"}) as call:
        quotes = options_chain.fetch_expiry(symbol, expiry)
        call.record_output({"status": "ok" if quotes is not None else "no_quotes"})
    if quotes is None or built.fetched is None:
        built.unusable.add(expiry)  # not asked again while the report is cached
        raise NoUsableQuotes(expiry)
    built.fetched.chains[expiry] = quotes
    s = om.smile(quotes, built.fetched.spot, quoted_at, built.parts["rate"], built.fetched.dividend_yield)
    if s is None:
        built.unusable.add(expiry)
        raise NoUsableQuotes(expiry)
    built.smiles[expiry] = s
    return s


async def get_chain(
    session: AsyncSession, symbol: str, expiry: date, *, now: datetime | None = None, track: bool = True
) -> ExpiryChain:
    built = (await _entry_for(session, symbol, now=now, track=track)).built
    await _let_go(session)  # no database connection while Yahoo is asked
    if built.fetched is None or expiry not in built.fetched.expiries:
        raise ExpiryNotListed(expiry)
    s = built.smiles.get(expiry)
    if s is None:
        async with _locks.setdefault(symbol, asyncio.Lock()):  # one fetch per new expiry
            s = built.smiles.get(expiry)
            if s is None:
                if expiry in built.fetched.chains or expiry in built.unusable:
                    raise NoUsableQuotes(expiry)
                s = await options_chain.on_options_thread(_fetch_expiry, symbol, expiry, built)
    return await options_chain.on_options_thread(oa.expiry_chain, built.fetched.chains[expiry], s, built.fetched.spot)


@dataclass(frozen=True)
class ChainRead:
    """A batch of expiries read together, with the build's spot and listing.
    ``unavailable`` says why there's no batch, when there isn't one."""

    quoted_at: datetime
    spot: float | None
    listed: tuple[date, ...]
    smiles: dict[date, Smile]
    unavailable: str | None = None


Pick = Callable[[tuple[date, ...], datetime], set[date]]
MAX_PICKED = 12  # a batch's expiries: six events, two each
BATCH_SECONDS = 45.0  # a dozen expiries, two Yahoo calls each, on the options thread
_batch_locks: dict[str, asyncio.Lock] = {}


async def _let_go(session: AsyncSession | None) -> None:
    """End the request's database work before Yahoo is asked: an idle
    connection held through a dozen fetches would starve the pool."""
    if session is not None:
        await session.close()


def _wanted(built: _Built, pick: Pick, quoted_at: datetime) -> list[date]:
    """The picked expiries, listed ones only, at most MAX_PICKED."""
    if built.fetched is None:
        return []
    return sorted(pick(built.fetched.expiries, quoted_at) & set(built.fetched.expiries))[:MAX_PICKED]


def _no_batch(built: _Built, now: datetime) -> str | None:
    """Why a batch can't be read into the build now, or None. Not into an
    earlier session's build (served stale), whose spot and listing are the
    session before's; not after a failure, until RETRY_AFTER_FAILURE_SECONDS."""
    if built.parts["quoted_at"].astimezone(mc.ET).date() != mc.quote_time(now).astimezone(mc.ET).date():
        return "the cached report is an earlier session's while Yahoo isn't answering"
    if built.batch_failed_at is not None and _clock() - built.batch_failed_at < RETRY_AFTER_FAILURE_SECONDS:
        return "Yahoo didn't answer for the expiries around the events; try again in a few minutes"
    return None


def batch_fetches(symbol: str, pick: Pick, *, now: datetime | None = None) -> int:
    """The expiries a ``read_batch`` would ask Yahoo for: none once the
    build's batch is read or when it can't be, MAX_PICKED (the worst) when
    the build itself isn't cached. The router charges lookups by it."""
    entry = _fresh(symbol)
    if entry is None:
        return MAX_PICKED
    built, now = entry.built, now or _now()
    if built.fetched is None or built.batch is not None or _no_batch(built, now) is not None:
        return 0
    return len(_wanted(built, pick, mc.quote_time(now)))


def _batch_smile(symbol: str, expiry: date, built: _Built, quoted_at: datetime) -> Smile | None:
    """One expiry's smile at the batch's quote time, its quotes not kept. Blocking."""
    if built.fetched is None:  # the caller checks; kept for the type
        return None
    with log_external_call("yfinance.options", {"symbol": symbol, "purpose": "macro"}) as call:
        quotes = options_chain.fetch_expiry(symbol, expiry)
        call.record_output({"status": "ok" if quotes is not None else "no_quotes"})
    if quotes is None:
        return None
    return om.smile(quotes, built.fetched.spot, quoted_at, built.parts["rate"], built.fetched.dividend_yield)


async def _read_batch(symbol: str, built: _Built, pick: Pick, quoted_at: datetime) -> _Batch:
    smiles: dict[date, Smile] = {}
    for expiry in _wanted(built, pick, quoted_at):
        s = await options_chain.on_options_thread(_batch_smile, symbol, expiry, built, quoted_at)
        if s is not None:
            smiles[expiry] = s
    return _Batch(quoted_at=quoted_at, smiles=smiles)


async def read_batch(
    session: AsyncSession, symbol: str, pick: Pick, *, now: datetime | None = None, track: bool = True
) -> ChainRead:
    """The expiries ``pick`` chooses, read together at one quote time, once
    per build (the macro route). One read with the build and one minutes
    later would pair two markets' prices, so the build's own aren't reused.
    Its own lock, not the report's: a rebuild or a ``/chain`` read doesn't
    wait for a dozen fetches. A batch that fails or runs past BATCH_SECONDS
    isn't kept, says so, and isn't asked for again for a while."""
    entry = await _entry_for(session, symbol, now=now, track=track)
    await _let_go(session)  # no database connection while Yahoo is asked
    built, now = entry.built, now or _now()
    if built.fetched is None:
        return ChainRead(quoted_at=built.parts["quoted_at"], spot=None, listed=(), smiles={})
    spot = built.fetched.spot if built.fetched.spot > 0 else None
    async with _batch_locks.setdefault(symbol, asyncio.Lock()):
        if built.batch is None:
            reason = _no_batch(built, now)
            if reason is not None:
                return ChainRead(quoted_at=built.parts["quoted_at"], spot=spot, listed=built.fetched.expiries, smiles={}, unavailable=reason)
            try:
                async with asyncio.timeout(BATCH_SECONDS):
                    built.batch = await _read_batch(symbol, built, pick, mc.quote_time(now))
            except Exception:
                logger.exception("the macro batch for %s failed", symbol)
                built.batch_failed_at = _clock()
                return ChainRead(
                    quoted_at=built.parts["quoted_at"], spot=spot, listed=built.fetched.expiries, smiles={},
                    unavailable=_no_batch(built, now),
                )
    batch = built.batch
    return ChainRead(quoted_at=batch.quoted_at, spot=spot, listed=built.fetched.expiries, smiles=dict(batch.smiles))
