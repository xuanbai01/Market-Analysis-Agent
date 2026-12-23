"""
Open interest by strike for the walls page (ADR 0008, amended 2026-12-23).

The nightly run stores one row a session for each
``OPTIONS_FULL_CHAIN_SYMBOLS`` ticker (``options_full_chain``); this reads
a session's row back, the latest by default, with the sessions stored so
the page can step back through them. Stored data only: it never asks
Yahoo, so it costs nothing and isn't rate-limited.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.options import ExpiryOpenInterest, OpenInterestByStrike
from app.services import options_snapshot_store as store

logger = logging.getLogger(__name__)

# Sessions listed for the page to step back through: about three months.
SESSIONS_LISTED = 60


class NotStored(Exception):
    """No open interest by strike is stored for the symbol, or the session."""


async def open_interest(session: AsyncSession, symbol: str, trade_date: date | None = None) -> OpenInterestByStrike:
    sessions = await store.strike_sessions(session, symbol, SESSIONS_LISTED)
    if not sessions:
        raise NotStored(symbol)
    row = await store.strikes_row(session, symbol, trade_date or sessions[0])
    if row is None:
        raise NotStored(symbol)
    return OpenInterestByStrike(
        symbol=row.symbol, trade_date=row.trade_date, as_of=row.as_of, spot=row.spot, band=row.band,
        expiries=_expiries(row.symbol, row.trade_date, row.expiries), sessions=sessions,
    )


def _expiries(symbol: str, trade_date: date, stored: dict[str, Any]) -> list[ExpiryOpenInterest]:
    """The stored expiries, nearest first. The nightly run writes them
    whole, but a restored backup could hold one that isn't (a key that's no
    date, lists out of step, a wrong type): each such expiry is left out
    and counted in a warning, rather than the session failing for good."""
    expiries: list[ExpiryOpenInterest] = []
    malformed = 0
    for key, fields in stored.items():
        try:
            expiry = date.fromisoformat(key)
            expiries.append(ExpiryOpenInterest(expiry=expiry, days=(expiry - trade_date).days, **fields))
        except (TypeError, ValueError):  # pydantic's ValidationError is a ValueError
            malformed += 1
    if malformed:
        logger.warning(
            "open interest by strike: %d malformed expiries left out of %s's %s session", malformed, symbol, trade_date
        )
    return sorted(expiries, key=lambda e: e.expiry)
