"""What a roll needs that the positions read doesn't have (ADR 0010, feature
4, "roll and manage"; ADR 0009): the expiries tastytrade lists for a
symbol, one expiry's listed strikes, and live quotes for the strikes asked.

The positions page prices the held legs from their own live quotes; this
gives it the other side, the contracts a roll would open. The live chain
(`owner_live_chain`) quotes only the strikes nearest the price, so a held
strike further out could be missing there; here the strikes are asked for by
name, up to MAX_STRIKES. The strikes come from the nested chain the live
chain already keeps (10 minutes), the quotes from tastytrade's REST quotes.
Memory only, never stored, never sent to a model; logged as counts.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections import OrderedDict
from collections.abc import Sequence
from datetime import UTC, date, datetime
from typing import Any

from app.schemas.owner import RollQuotes, RollStrike
from app.services import market_calendar as mc
from app.services import options_chain
from app.services import owner_live_chain as lc
from app.services import tastytrade_client as tt
from app.services.owner_positions import (
    failure_reason,
    field_of,
    finite_number,
    items_of,
    live_quote,
)

logger = logging.getLogger(__name__)

MAX_STRIKES = 8  # a four-legged roll's new strikes, with room to compare
CACHE_SECONDS = 10.0
MAX_KEPT = 8
BUILD_SECONDS = 20.0
STRIKE_TOLERANCE = 1e-6


class RollUnavailable(Exception):
    """tastytrade couldn't be read: the reason, for the page."""


class NotListed(Exception):
    """tastytrade lists no such expiry (or it has closed)."""


_kept: OrderedDict[tuple[str, date, tuple[float, ...]], tuple[float, RollQuotes]] = OrderedDict()
_locks: dict[tuple[str, date, tuple[float, ...]], asyncio.Lock] = {}
_users: dict[tuple[str, date, tuple[float, ...]], int] = {}


def _clock() -> float:
    return time.monotonic()


def _now() -> datetime:
    return datetime.now(UTC)


def reset() -> None:
    """Forget every kept read (tests)."""
    _kept.clear()
    _locks.clear()
    _users.clear()


def _matched(listed: list[tuple[float, str, str]], strikes: Sequence[float]) -> tuple[list[tuple[float, str, str]], list[float]]:
    """The listed rows for the strikes asked, and the strikes not listed."""
    found: list[tuple[float, str, str]] = []
    missing: list[float] = []
    for k in strikes:
        row = next((r for r in listed if abs(r[0] - k) <= STRIKE_TOLERANCE), None)
        if row is None:
            missing.append(k)
        else:
            found.append(row)
    return found, missing


async def _quotes(kind: str, symbols: list[str]) -> dict[str, dict[str, Any]]:
    """tastytrade's quotes for ``symbols`` (at most 2 × MAX_STRIKES, one call)."""
    if not symbols:
        return {}
    payload = await tt.get("/market-data/by-type", {kind: ",".join(symbols)}, op="quotes")
    out: dict[str, dict[str, Any]] = {}
    for item in items_of(payload, strict=True):  # a wrong shape fails the read
        symbol = field_of(item, "symbol")
        if isinstance(symbol, str) and symbol in symbols:
            out[symbol] = item
    return out


async def _build(symbol: str, expiry: date, strikes: tuple[float, ...]) -> RollQuotes:
    quoted_at = mc.live_quote_time(_now())
    chain = await lc.expirations(symbol)
    expiries = sorted(
        day for day in (date.fromisoformat(d) for d in chain) if mc.years_to_expiry(quoted_at, day) > 0
    )
    if expiry not in expiries:
        raise NotListed(expiry)
    root = symbol.upper().replace("-", "").replace(".", "")
    # Every OCC symbol of the expiry is parsed: on the options thread.
    listed = await options_chain.on_options_thread(lc.standard_strikes, chain, expiry, root)
    if not listed:
        raise NotListed(expiry)
    found, unlisted = _matched(listed, strikes)
    options = await _quotes("equity-option", [s for _, call, put in found for s in (call, put)])
    underlying = symbol.upper().replace("-", "/").replace(".", "/")
    equity = (await _quotes("equity", [underlying])).get(underlying, {})
    spot = finite_number(field_of(equity, "mark")) or finite_number(field_of(equity, "mid"))
    quoted = [
        RollStrike(
            strike=k,
            call=live_quote(options[call]) if call in options else None,
            put=live_quote(options[put]) if put in options else None,
        )
        for k, call, put in found
    ]
    logger.info("owner roll quotes: %d strikes asked, %d listed, %d quotes", len(strikes), len(found), len(options))
    return RollQuotes(
        symbol=symbol, expiry=expiry, quoted_at=quoted_at, spot=spot if spot and spot > 0 else None,
        expiries=expiries, strikes=[k for k, _, _ in listed], quotes=quoted, unlisted=unlisted,
    )


def _keep(key: tuple[str, date, tuple[float, ...]], built: RollQuotes) -> None:
    _kept[key] = (_clock(), built)
    _kept.move_to_end(key)
    while len(_kept) > MAX_KEPT:
        _kept.popitem(last=False)


async def roll_quotes(symbol: str, expiry: date, strikes: Sequence[float]) -> RollQuotes:
    """``symbol``'s listed expiries, ``expiry``'s listed strikes and live
    quotes for ``strikes`` (at most MAX_STRIKES), at most CACHE_SECONDS old.
    ``NotListed`` when tastytrade lists no such expiry; ``RollUnavailable``
    with the reason otherwise."""
    if not tt.is_configured():
        raise RollUnavailable("tastytrade isn't set up on the server")
    key = (symbol.upper(), expiry, tuple(sorted(set(strikes))[:MAX_STRIKES]))
    _users[key] = _users.get(key, 0) + 1
    lock = _locks.setdefault(key, asyncio.Lock())
    try:
        async with asyncio.timeout(BUILD_SECONDS), lock:
            cached = _kept.get(key)
            if cached is not None and _clock() - cached[0] < CACHE_SECONDS:
                return cached[1]
            built = await _build(*key)
            _keep(key, built)
            return built
    except (tt.TastytradeUnavailable, tt.TastytradeNotFound, TimeoutError) as exc:
        raise RollUnavailable(failure_reason(exc)) from exc
    finally:
        _users[key] -= 1
        if _users[key] == 0:  # no lock left behind per read ever asked
            del _users[key]
            _locks.pop(key, None)
