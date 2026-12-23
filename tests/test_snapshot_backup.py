"""The IV history's copy off Neon (ADR 0008; app/services/snapshot_backup.py):
the rows go out one JSON line each and come back without replacing a stored
row. The parsing runs anywhere; export and restore run on the test Postgres."""
from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.options import OptionIvSnapshot, OptionOiTotal
from app.services import snapshot_backup as backup

FRIDAY = date(2026, 11, 13)


def _snapshot(symbol: str, iv30: float = 0.25, trade_date: date = FRIDAY) -> dict[str, Any]:
    return {
        "symbol": symbol,
        "trade_date": trade_date,
        "as_of": datetime(2026, 11, 13, 21, 10, tzinfo=UTC),
        "method_version": 2,
        "spot": 100.0,
        "rate": 0.04,
        "iv30": iv30,
        "iv30_extrapolated": False,
        "iv90": None,
        "iv90_extrapolated": True,
        "skew25": 0.05,
        "rv20": 0.2,
        "rv60": 0.18,
        "call_open_interest": 10,
        "put_open_interest": 12,
        "call_volume": 3,
        "put_volume": 4,
        "next_earnings": date(2026, 11, 19),
        "detail": {"method_version": 2, "expiries": [{"expiry": "2026-12-18", "forward": 101.2}]},
    }


def _totals(symbol: str) -> dict[str, Any]:
    return {
        "symbol": symbol,
        "trade_date": FRIDAY,
        "as_of": datetime(2026, 11, 13, 21, 12, tzinfo=UTC),
        "call_open_interest": 1_000,
        "put_open_interest": 900,
        "call_volume": 50,
        "put_volume": 40,
        "expiries": 24,
        "listed": 24,
    }


# ── The file's lines, no database ─────────────────────────────────────────


def test_a_row_goes_out_as_one_line_and_comes_back_with_its_types() -> None:
    line = backup.to_line("option_iv_snapshots", _snapshot("SPY"))
    assert "\n" not in line
    rows, skipped = backup.parse_lines([line])
    assert skipped == 0
    assert rows == {"option_iv_snapshots": [_snapshot("SPY")]}


def test_reading_skips_what_isnt_a_row_and_counts_it() -> None:
    lines = [
        "\ufeff" + backup.to_line("option_oi_totals", _totals("QQQ")) + "\r",  # a BOM and a CR, as Windows writes them
        "",
        "Connecting to fdaa:0:1::2... complete",  # what `fly ssh console` can print
        '{"table": "candles", "row": {}}',  # a table the copy doesn't hold
        "[1, 2]",
        '{"table": "option_iv_snapshots"}',
    ]
    rows, skipped = backup.parse_lines(lines)
    assert rows == {"option_oi_totals": [_totals("QQQ")]}
    assert skipped == 4


def test_reading_drops_a_column_the_table_no_longer_has() -> None:
    line = backup.to_line("option_oi_totals", {**_totals("QQQ"), "retired": 1})
    rows, _ = backup.parse_lines([line])
    assert rows["option_oi_totals"] == [_totals("QQQ")]


@pytest.mark.parametrize(
    ("counts", "expected"),
    [
        ({"read": 3, "inserted": 1, "already_stored": 2, "skipped": 0}, "read 3 rows: 1 restored, 2 already stored, 0 lines skipped"),
    ],
)
def test_the_summary_is_counts_only(counts: dict[str, int], expected: str) -> None:
    assert backup.summary(counts) == expected


# ── Export and restore, on Postgres ───────────────────────────────────────


async def _store(session: AsyncSession, snapshots: list[dict[str, Any]], totals: list[dict[str, Any]]) -> None:
    session.add_all([OptionIvSnapshot(**row) for row in snapshots] + [OptionOiTotal(**row) for row in totals])
    await session.commit()


async def test_an_export_restores_into_an_emptied_table(db_session: AsyncSession) -> None:
    await _store(db_session, [_snapshot("SPY"), _snapshot("NVDA", iv30=0.5)], [_totals("QQQ")])
    lines = await backup.export(db_session)
    assert len(lines) == 3
    await db_session.execute(delete(OptionIvSnapshot))
    await db_session.execute(delete(OptionOiTotal))
    await db_session.commit()

    rows, skipped = backup.parse_lines(lines)
    counts = await backup.restore(db_session, rows)
    assert counts == {"read": 3, "inserted": 3, "already_stored": 0}
    stored = (await db_session.execute(select(OptionIvSnapshot).order_by(OptionIvSnapshot.symbol))).scalars().all()
    assert [(r.symbol, r.iv30, r.detail["expiries"][0]["forward"]) for r in stored] == [("NVDA", 0.5, 101.2), ("SPY", 0.25, 101.2)]
    assert (await db_session.execute(select(OptionOiTotal.symbol))).scalars().all() == ["QQQ"]


async def test_a_restore_never_replaces_a_stored_row(db_session: AsyncSession) -> None:
    await _store(db_session, [_snapshot("SPY", iv30=0.15)], [])
    rows, _ = backup.parse_lines([backup.to_line("option_iv_snapshots", _snapshot("SPY", iv30=0.99))])
    counts = await backup.restore(db_session, rows)
    assert counts == {"read": 1, "inserted": 0, "already_stored": 1}
    assert (await db_session.execute(select(OptionIvSnapshot.iv30))).scalars().all() == [0.15]


async def test_a_restore_goes_in_batches(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(backup, "RESTORE_BATCH", 2)
    rows = {"option_iv_snapshots": [_snapshot(s) for s in ("AAPL", "KO", "MSFT", "NVDA", "SPY")]}
    counts = await backup.restore(db_session, rows)
    assert counts == {"read": 5, "inserted": 5, "already_stored": 0}
