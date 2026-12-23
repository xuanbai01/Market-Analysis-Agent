"""A copy of the IV history kept off Neon (ADR 0008).

The daily snapshots (``option_iv_snapshots``), the whole-chain open interest
totals (``option_oi_totals``) and the open interest by strike
(``option_oi_strikes``, the walls page) are the one dataset here that can't
be fetched again, and Neon's free plan restores only its last 6 hours. Every
other table can be rebuilt: reports, prices, the trade copy from tastytrade.

Export, run on the API's machine; the file lands on the owner's PC (through
cmd, since PowerShell's ``>`` writes UTF-16):

    cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history.jsonl"

Restore, from the owner's PC with the database's address (Neon's console),
into an empty or a partial database; what's stored stays as it is:

    $env:DATABASE_URL = Get-Clipboard; uv run python -m app.services.snapshot_backup restore iv-history.jsonl; Remove-Item Env:DATABASE_URL

(the address copied from Neon's console or the password manager, so the
password never lands in PowerShell's history; clear the clipboard after).

One JSON object a line, ``{"table": ..., "row": {...}}``, dates in ISO form,
table by table and oldest session first, streamed as read; the last line is
``{"end": true, "rows": N}``, so a file cut short (a dropped connection, a
killed command) is told apart from a whole one. A restore inserts each row
with ON CONFLICT DO NOTHING, as the daily run does: a stored row is never
replaced. Lines that aren't rows (a blank line, whatever ``fly ssh`` prints)
and rows missing a required column or holding a value of the wrong type (a
NaN or a NUL character nested in a JSON column included) are skipped and counted,
never inserted: one bad value would fail its whole batch. A database error
stops the restore with its class name only, never the values it quotes.
A restore from a file cut short restores what it read and exits 1.
What's printed besides the export itself is counts only, never a row: the
symbols include the tickers the owner viewed (security.md A01).
"""
from __future__ import annotations

import asyncio
import json
import math
import sys
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    Integer,
    SmallInteger,
    String,
    select,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.options import OptionIvSnapshot, OptionOiStrikes, OptionOiTotal

_Model = type[OptionIvSnapshot] | type[OptionOiTotal] | type[OptionOiStrikes]
TABLES: dict[str, _Model] = {
    OptionIvSnapshot.__tablename__: OptionIvSnapshot,
    OptionOiTotal.__tablename__: OptionOiTotal,
    OptionOiStrikes.__tablename__: OptionOiStrikes,
}
# Rows a restore inserts per statement: 500 snapshots are 9,500 parameters,
# well under asyncpg's 32,767. An export reads this many at a time too.
RESTORE_BATCH = 500
# A session's open interest by strike is about 50 KB for SPY, so 500 of them
# would be a 25 MB statement and as much held in memory; 20 are about 1 MB.
STRIKES_BATCH = 20


def _batch(table: str) -> int:
    return STRIKES_BATCH if table == OptionOiStrikes.__tablename__ else RESTORE_BATCH


@dataclass
class Parsed:
    rows: dict[str, list[dict[str, Any]]]
    # Lines that weren't a row, and rows missing a required column.
    skipped: int
    # The file ends with its row count, and that count matches what was read.
    complete: bool


def _jsonable(value: Any) -> Any:
    return value.isoformat() if isinstance(value, date | datetime) else value


def to_line(table: str, row: dict[str, Any]) -> str:
    """One row as one line of the file."""
    return json.dumps({"table": table, "row": {k: _jsonable(v) for k, v in row.items()}}, separators=(",", ":"))


def end_line(rows: int) -> str:
    """The file's last line: how many rows it holds."""
    return json.dumps({"end": True, "rows": rows}, separators=(",", ":"))


class _WrongType(ValueError):
    """A read value that isn't what its column holds."""


def _integer_limit(column_type: Integer) -> int:
    """The magnitude past which Postgres refuses the column's integer: one
    such value would fail its whole batch at insert."""
    if isinstance(column_type, SmallInteger):
        return 2**15
    if isinstance(column_type, BigInteger):
        return 2**63
    return 2**31


def _value(column_type: Any, value: Any) -> Any:
    """``value`` as its column holds it, or ``_WrongType``. A bool is no
    number (JSON keeps them apart; Python's bool is an int), a count has no
    fraction, and json reads NaN and Infinity as floats."""
    if isinstance(column_type, DateTime):
        return datetime.fromisoformat(value)
    if isinstance(column_type, Date):
        return date.fromisoformat(value)
    if isinstance(column_type, Boolean):
        if isinstance(value, bool):
            return value
    elif isinstance(column_type, Integer):
        limit = _integer_limit(column_type)
        if isinstance(value, int) and not isinstance(value, bool) and -limit <= value < limit:
            return value
    elif isinstance(column_type, Float):
        if isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value):
            return float(value)
    elif isinstance(column_type, String):
        if isinstance(value, str) and (column_type.length is None or len(value) <= column_type.length):
            return value
    elif isinstance(column_type, JSON):
        if isinstance(value, dict) and _jsonb_safe(value):
            return value
    raise _WrongType(type(value).__name__)


def _jsonb_safe(value: Any) -> bool:
    """No NaN, infinity or NUL character anywhere in ``value``, keys
    included: jsonb refuses each, and one would fail its whole batch."""
    if isinstance(value, float):
        return math.isfinite(value)
    if isinstance(value, str):
        return "\x00" not in value
    if isinstance(value, dict):
        return all(_jsonb_safe(k) and _jsonb_safe(v) for k, v in value.items())
    if isinstance(value, list):
        return all(_jsonb_safe(v) for v in value)
    return True


def _typed(model: _Model, row: dict[str, Any]) -> dict[str, Any] | None:
    """A read row with its dates back as dates and only the table's columns;
    None when a required column is missing or null, or any value isn't of
    its column's type."""
    typed: dict[str, Any] = {}
    for column in model.__table__.columns:
        value = row.get(column.name)
        if value is None:
            if not column.nullable:
                return None
            if column.name in row:
                typed[column.name] = None
            continue
        try:
            typed[column.name] = _value(column.type, value)
        except (TypeError, ValueError):
            return None
    return typed


def parse_lines(lines: list[str]) -> Parsed:
    """The file's rows by table, what was skipped, and whether it's whole."""
    rows: dict[str, list[dict[str, Any]]] = {}
    skipped = 0
    declared: int | None = None
    for raw in lines:
        line = raw.strip().lstrip("\ufeff")
        if not line:
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            skipped += 1
            continue
        if isinstance(entry, dict) and entry.get("end") is True and isinstance(entry.get("rows"), int):
            declared = entry["rows"]
            continue
        if not isinstance(entry, dict) or entry.get("table") not in TABLES or not isinstance(entry.get("row"), dict):
            skipped += 1
            continue
        typed = _typed(TABLES[entry["table"]], entry["row"])
        if typed is None:
            skipped += 1
            continue
        rows.setdefault(entry["table"], []).append(typed)
    read = sum(len(table_rows) for table_rows in rows.values())
    return Parsed(rows=rows, skipped=skipped, complete=declared is not None and declared == read)


def _as_row(obj: OptionIvSnapshot | OptionOiTotal | OptionOiStrikes) -> dict[str, Any]:
    return {column.name: getattr(obj, column.name) for column in obj.__table__.columns}


async def export(session: AsyncSession) -> AsyncIterator[str]:
    """Every row of the tables as lines, table by table and oldest session
    first, read a batch at a time rather than all at once."""
    for table, model in TABLES.items():
        stmt = select(model).order_by(model.trade_date, model.symbol).execution_options(yield_per=_batch(table))
        result = await session.stream_scalars(stmt)
        async for obj in result:
            yield to_line(table, _as_row(obj))


async def restore(session: AsyncSession, rows: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
    """Insert the rows that aren't stored; a stored row is left as it was."""
    counts = {"read": 0, "inserted": 0, "already_stored": 0}
    for table, table_rows in rows.items():
        model = TABLES[table]
        size = _batch(table)
        for start in range(0, len(table_rows), size):
            batch = table_rows[start : start + size]
            stmt = pg_insert(model).values(batch).on_conflict_do_nothing(index_elements=[model.symbol, model.trade_date])
            result = await session.execute(stmt)
            await session.commit()
            counts["read"] += len(batch)
            counts["inserted"] += result.rowcount
            counts["already_stored"] += len(batch) - result.rowcount
    return counts


def summary(counts: dict[str, int]) -> str:
    return (
        f"read {counts['read']} rows: {counts['inserted']} restored, "
        f"{counts['already_stored']} already stored, {counts['skipped']} lines skipped"
    )


async def main(argv: list[str]) -> int:
    from app.db.session import SessionLocal  # the real database, only when run

    if argv[:1] == ["export"] and len(argv) == 1:
        written = 0
        async with SessionLocal() as session:
            async for line in export(session):
                sys.stdout.write(line + "\n")
                written += 1
        sys.stdout.write(end_line(written) + "\n")
        sys.stdout.flush()
        print(f"exported {written} rows", file=sys.stderr)
        return 0
    if argv[:1] == ["restore"] and len(argv) == 2:
        with open(argv[1], encoding="utf-8-sig") as file:
            parsed = parse_lines(file.readlines())
        if not parsed.complete:
            print("warning: the file doesn't end with its row count, so it may be cut short", file=sys.stderr)
        async with SessionLocal() as session:
            try:
                counts = await restore(session, parsed.rows)
            except (SQLAlchemyError, OSError) as exc:
                # The class only: SQLAlchemy's message quotes the batch's
                # values, and the symbols include tickers the owner viewed.
                print(
                    f"restore stopped by {type(exc).__name__}: the batches before it went in, "
                    "and running it again is safe (a stored row is never replaced)",
                    file=sys.stderr,
                )
                return 1
        print(summary({**counts, "skipped": parsed.skipped}), file=sys.stderr)
        # What was read went in (each row whole, none replacing a stored one);
        # a script still has to tell this from a whole restore.
        return 0 if parsed.complete else 1
    print("usage: python -m app.services.snapshot_backup export | restore <file>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
