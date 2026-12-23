"""
Open interest by strike for the walls page (ADR 0008, amended 2026-12-23).

The nightly run stores one row a session for each
``OPTIONS_FULL_CHAIN_SYMBOLS`` ticker (``options_full_chain``); this reads
a session's row back, the latest by default, with the sessions stored so
the page can step back through them. Stored data only: it never asks
Yahoo, so it costs nothing and isn't rate-limited.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.options import ExpiryOpenInterest, OpenInterestByStrike
from app.services import options_snapshot_store as store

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
    expiries = [
        ExpiryOpenInterest(expiry=expiry, days=(expiry - row.trade_date).days, **fields)
        for expiry, fields in sorted((date.fromisoformat(k), v) for k, v in row.expiries.items())
    ]
    return OpenInterestByStrike(
        symbol=row.symbol, trade_date=row.trade_date, as_of=row.as_of, spot=row.spot, band=row.band,
        expiries=expiries, sessions=sessions,
    )
