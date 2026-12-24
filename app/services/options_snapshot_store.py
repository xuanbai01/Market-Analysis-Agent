"""
Reads and writes for the IV snapshot table, the whole-chain open interest
totals and the open interest by strike (ADR 0008).

Each write commits on its own: the run holds no connection while it
fetches from Yahoo between writes (CLAUDE.md: a request holds no database
connection while slow work runs).
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.observability import log_external_call
from app.db.models.options import OptionIvSnapshot, OptionOiStrikes, OptionOiTotal, OptionsTracked


async def stored_symbols(session: AsyncSession, trade_date: date) -> set[str]:
    with log_external_call("db.option_iv_snapshots.stored", {"trade_date": trade_date.isoformat()}) as call:
        result = await session.execute(
            select(OptionIvSnapshot.symbol).where(OptionIvSnapshot.trade_date == trade_date)
        )
        symbols = set(result.scalars().all())
        call.record_output({"count": len(symbols)})
    return symbols


async def stored_by_session(session: AsyncSession, trade_dates: list[date]) -> dict[date, set[str]]:
    """The symbols stored for each of ``trade_dates``; a date with none is left out."""
    with log_external_call("db.option_iv_snapshots.coverage", {"sessions": len(trade_dates)}) as call:
        result = await session.execute(
            select(OptionIvSnapshot.trade_date, OptionIvSnapshot.symbol).where(
                OptionIvSnapshot.trade_date.in_(trade_dates)
            )
        )
        stored: dict[date, set[str]] = {}
        for trade_date, symbol in result.all():
            stored.setdefault(trade_date, set()).add(symbol)
        call.record_output({"rows": sum(len(symbols) for symbols in stored.values())})
    return stored


async def first_sessions(session: AsyncSession, symbols: list[str]) -> dict[str, date]:
    """Each of ``symbols``' earliest stored session; one never stored is left out."""
    if not symbols:
        return {}
    result = await session.execute(
        select(OptionIvSnapshot.symbol, func.min(OptionIvSnapshot.trade_date))
        .where(OptionIvSnapshot.symbol.in_(symbols))
        .group_by(OptionIvSnapshot.symbol)
    )
    return {symbol: first for symbol, first in result.all()}


async def tracked_symbols(session: AsyncSession, since: datetime) -> list[str]:
    """Symbols whose options page was opened since ``since``, most recent first."""
    result = await session.execute(
        select(OptionsTracked.symbol)
        .where(OptionsTracked.last_viewed >= since)
        .order_by(OptionsTracked.last_viewed.desc())
    )
    return list(result.scalars().all())


async def insert_snapshot(session: AsyncSession, row: dict[str, Any]) -> bool:
    """Write one snapshot; False when the (symbol, trading day) is already
    stored, in which case the stored row is left as it was."""
    with log_external_call(
        "db.option_iv_snapshots.insert", {"symbol": row["symbol"], "trade_date": row["trade_date"].isoformat()}
    ) as call:
        stmt = pg_insert(OptionIvSnapshot).values(**row).on_conflict_do_nothing(
            index_elements=[OptionIvSnapshot.symbol, OptionIvSnapshot.trade_date]
        )
        result = await session.execute(stmt)
        await session.commit()
        written = bool(result.rowcount)
        call.record_output({"written": written})
    return written


async def iv30_history(session: AsyncSession, symbol: str, method_version: int) -> list[tuple[date, float]]:
    """``symbol``'s stored IV30s made by ``method_version``, oldest first."""
    result = await session.execute(
        select(OptionIvSnapshot.trade_date, OptionIvSnapshot.iv30)
        .where(
            OptionIvSnapshot.symbol == symbol,
            OptionIvSnapshot.method_version == method_version,
            OptionIvSnapshot.iv30.is_not(None),
        )
        .order_by(OptionIvSnapshot.trade_date)
    )
    return [(d, float(v)) for d, v in result.all()]


async def touch_tracked(session: AsyncSession, symbol: str, at: datetime) -> None:
    """Record that ``symbol``'s options page was opened; the daily run
    snapshots it for 60 days after."""
    stmt = pg_insert(OptionsTracked).values(symbol=symbol, last_viewed=at)
    stmt = stmt.on_conflict_do_update(index_elements=[OptionsTracked.symbol], set_={"last_viewed": stmt.excluded.last_viewed})
    await session.execute(stmt)
    await session.commit()


async def stored_totals(session: AsyncSession, trade_date: date) -> set[str]:
    """Symbols whose whole-chain totals for ``trade_date`` are stored."""
    result = await session.execute(select(OptionOiTotal.symbol).where(OptionOiTotal.trade_date == trade_date))
    return set(result.scalars().all())


async def insert_totals(session: AsyncSession, row: dict[str, Any]) -> bool:
    """Write one session's whole-chain totals; False when they're already
    stored, in which case the stored row is left as it was."""
    with log_external_call(
        "db.option_oi_totals.insert", {"symbol": row["symbol"], "trade_date": row["trade_date"].isoformat()}
    ) as call:
        stmt = pg_insert(OptionOiTotal).values(**row).on_conflict_do_nothing(
            index_elements=[OptionOiTotal.symbol, OptionOiTotal.trade_date]
        )
        result = await session.execute(stmt)
        await session.commit()
        written = bool(result.rowcount)
        call.record_output({"written": written})
    return written


async def open_interest_history(session: AsyncSession, symbol: str) -> list[OptionOiTotal]:
    """``symbol``'s stored whole-chain totals, oldest first."""
    result = await session.execute(
        select(OptionOiTotal).where(OptionOiTotal.symbol == symbol).order_by(OptionOiTotal.trade_date)
    )
    return list(result.scalars().all())


async def insert_strikes(session: AsyncSession, row: dict[str, Any]) -> bool:
    """Write one session's open interest by strike; False when it's already
    stored, in which case the stored row is left as it was."""
    with log_external_call(
        "db.option_oi_strikes.insert", {"symbol": row["symbol"], "trade_date": row["trade_date"].isoformat()}
    ) as call:
        stmt = pg_insert(OptionOiStrikes).values(**row).on_conflict_do_nothing(
            index_elements=[OptionOiStrikes.symbol, OptionOiStrikes.trade_date]
        )
        result = await session.execute(stmt)
        await session.commit()
        written = bool(result.rowcount)
        call.record_output({"written": written, "expiries": len(row["expiries"])})
    return written


async def strike_sessions(session: AsyncSession, symbol: str, limit: int) -> list[date]:
    """The sessions ``symbol``'s open interest by strike is stored for,
    newest first, at most ``limit``."""
    result = await session.execute(
        select(OptionOiStrikes.trade_date)
        .where(OptionOiStrikes.symbol == symbol)
        .order_by(OptionOiStrikes.trade_date.desc())
        .limit(limit)
    )
    return list(result.scalars().all())


async def strikes_row(session: AsyncSession, symbol: str, trade_date: date) -> OptionOiStrikes | None:
    """``symbol``'s open interest by strike for ``trade_date``, if stored."""
    result = await session.execute(
        select(OptionOiStrikes).where(OptionOiStrikes.symbol == symbol, OptionOiStrikes.trade_date == trade_date)
    )
    return result.scalar_one_or_none()
