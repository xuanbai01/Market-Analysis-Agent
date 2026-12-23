"""A copy of the IV history kept off Neon (ADR 0008).

The daily snapshots (``option_iv_snapshots``) and the whole-chain open
interest totals (``option_oi_totals``) are the one dataset here that can't
be fetched again, and Neon's free plan restores only its last 6 hours. Every
other table can be rebuilt: reports, prices, the trade copy from tastytrade.

Export, run on the API's machine; the file lands on the owner's PC (through
cmd, since PowerShell's ``>`` writes UTF-16):

    cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history.jsonl"

Restore, from the owner's PC with the database's address (Neon's console),
into an empty or a partial database; what's stored stays as it is:

    $env:DATABASE_URL = "postgresql+asyncpg://..."; uv run python -m app.services.snapshot_backup restore iv-history.jsonl

One JSON object a line, ``{"table": ..., "row": {...}}``, dates in ISO form.
A restore inserts each row with ON CONFLICT DO NOTHING, as the daily run
does: a stored row is never replaced. Lines that aren't rows (a blank line,
whatever ``fly ssh`` prints) are skipped and counted. What's printed besides
the export itself is counts only, never a row: the symbols include the
tickers the owner viewed (security.md A01).
"""
from __future__ import annotations

import asyncio
import json
import sys
from datetime import date, datetime
from typing import Any

from sqlalchemy import Date, DateTime, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.options import OptionIvSnapshot, OptionOiTotal

TABLES: dict[str, type[OptionIvSnapshot] | type[OptionOiTotal]] = {
    OptionIvSnapshot.__tablename__: OptionIvSnapshot,
    OptionOiTotal.__tablename__: OptionOiTotal,
}
# Rows a restore inserts per statement: 500 snapshots are 9,500 parameters,
# well under asyncpg's 32,767.
RESTORE_BATCH = 500


def _jsonable(value: Any) -> Any:
    return value.isoformat() if isinstance(value, date | datetime) else value


def to_line(table: str, row: dict[str, Any]) -> str:
    """One row as one line of the file."""
    return json.dumps({"table": table, "row": {k: _jsonable(v) for k, v in row.items()}}, separators=(",", ":"))


def _typed(model: type[OptionIvSnapshot] | type[OptionOiTotal], row: dict[str, Any]) -> dict[str, Any]:
    """A read row with its dates back as dates, and only the table's columns."""
    typed: dict[str, Any] = {}
    for column in model.__table__.columns:
        if column.name not in row:
            continue
        value = row[column.name]
        if value is not None and isinstance(column.type, DateTime):
            value = datetime.fromisoformat(value)
        elif value is not None and isinstance(column.type, Date):
            value = date.fromisoformat(value)
        typed[column.name] = value
    return typed


def parse_lines(lines: list[str]) -> tuple[dict[str, list[dict[str, Any]]], int]:
    """The file's rows by table, and how many lines weren't a row."""
    rows: dict[str, list[dict[str, Any]]] = {}
    skipped = 0
    for raw in lines:
        line = raw.strip().lstrip("\ufeff")
        if not line:
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            skipped += 1
            continue
        if not isinstance(entry, dict) or entry.get("table") not in TABLES or not isinstance(entry.get("row"), dict):
            skipped += 1
            continue
        rows.setdefault(entry["table"], []).append(_typed(TABLES[entry["table"]], entry["row"]))
    return rows, skipped


def _as_row(obj: OptionIvSnapshot | OptionOiTotal) -> dict[str, Any]:
    return {column.name: getattr(obj, column.name) for column in obj.__table__.columns}


async def export(session: AsyncSession) -> list[str]:
    """Every row of both tables as lines, oldest session first."""
    lines: list[str] = []
    for table, model in TABLES.items():
        result = await session.execute(select(model).order_by(model.trade_date, model.symbol))
        lines.extend(to_line(table, _as_row(obj)) for obj in result.scalars().all())
    return lines


async def restore(session: AsyncSession, rows: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
    """Insert the rows that aren't stored; a stored row is left as it was."""
    counts = {"read": 0, "inserted": 0, "already_stored": 0}
    for table, table_rows in rows.items():
        model = TABLES[table]
        for start in range(0, len(table_rows), RESTORE_BATCH):
            batch = table_rows[start : start + RESTORE_BATCH]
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
        async with SessionLocal() as session:
            lines = await export(session)
        sys.stdout.write("".join(line + "\n" for line in lines))
        sys.stdout.flush()
        print(f"exported {len(lines)} rows", file=sys.stderr)
        return 0
    if argv[:1] == ["restore"] and len(argv) == 2:
        with open(argv[1], encoding="utf-8-sig") as file:
            rows, skipped = parse_lines(file.readlines())
        async with SessionLocal() as session:
            counts = await restore(session, rows)
        print(summary({**counts, "skipped": skipped}), file=sys.stderr)
        return 0
    print("usage: python -m app.services.snapshot_backup export | restore <file>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
