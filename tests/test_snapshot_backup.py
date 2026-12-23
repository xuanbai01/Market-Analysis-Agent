"""The IV history's copy off Neon (ADR 0008; app/services/snapshot_backup.py):
the rows go out one JSON line each and come back without replacing a stored
row. The parsing runs anywhere; export and restore run on the test Postgres."""
from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.options import OptionIvSnapshot, OptionOiStrikes, OptionOiTotal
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


def _strikes(symbol: str, trade_date: date = FRIDAY) -> dict[str, Any]:
    return {
        "symbol": symbol,
        "trade_date": trade_date,
        "as_of": datetime(2026, 11, 13, 21, 12, tzinfo=UTC),
        "spot": 100.5,
        "band": 0.3,
        "expiries": {
            "2026-11-20": {
                "call_open_interest": 30, "put_open_interest": 7, "max_pain": 100.0,
                "strikes": [97.5, 100.0], "calls": [10, 20], "puts": [4, 3],
            },
        },
    }


# ── The file's lines, no database ─────────────────────────────────────────


def test_a_row_goes_out_as_one_line_and_comes_back_with_its_types() -> None:
    line = backup.to_line("option_iv_snapshots", _snapshot("SPY"))
    assert "\n" not in line
    parsed = backup.parse_lines([line, backup.end_line(1)])
    assert parsed.skipped == 0
    assert parsed.complete
    assert parsed.rows == {"option_iv_snapshots": [_snapshot("SPY")]}


def test_reading_skips_what_isnt_a_row_and_counts_it() -> None:
    lines = [
        "\ufeff" + backup.to_line("option_oi_totals", _totals("QQQ")) + "\r",  # a BOM and a CR, as Windows writes them
        "",
        "Connecting to fdaa:0:1::2... complete",  # what `fly ssh console` can print
        '{"table": "candles", "row": {}}',  # a table the copy doesn't hold
        "[1, 2]",
        '{"table": "option_iv_snapshots"}',
    ]
    parsed = backup.parse_lines(lines)
    assert parsed.rows == {"option_oi_totals": [_totals("QQQ")]}
    assert parsed.skipped == 4


@pytest.mark.parametrize(
    "broken",
    [
        {"symbol": "SPY"},  # cut short: most columns missing
        {**_totals("SPY"), "trade_date": None},  # a required column null
        {**_totals("SPY"), "trade_date": "13/11/2026"},  # not a date
        {**_totals("SPY"), "as_of": 17},  # not a time
    ],
)
def test_a_row_missing_a_required_column_is_skipped_not_restored(broken: dict[str, Any]) -> None:
    line = '{"table":"option_oi_totals","row":' + backup.json.dumps({k: backup._jsonable(v) for k, v in broken.items()}) + "}"
    parsed = backup.parse_lines([line, backup.to_line("option_oi_totals", _totals("QQQ"))])
    assert parsed.rows == {"option_oi_totals": [_totals("QQQ")]}
    assert parsed.skipped == 1


@pytest.mark.parametrize(
    ("table", "column", "value"),
    [
        ("option_iv_snapshots", "iv30", "0.25"),  # a number written as text
        ("option_iv_snapshots", "spot", True),  # a bool is no price
        ("option_iv_snapshots", "spot", float("nan")),  # json reads NaN as a float
        ("option_iv_snapshots", "call_open_interest", 1.5),  # a count with a fraction
        ("option_iv_snapshots", "iv30_extrapolated", "false"),  # a flag written as text
        ("option_iv_snapshots", "method_version", "2"),
        ("option_iv_snapshots", "detail", []),  # the detail is an object
        ("option_iv_snapshots", "symbol", 17),
        ("option_iv_snapshots", "symbol", "X" * 17),  # longer than the column
        ("option_oi_totals", "expiries", 40_000),  # past a smallint
        ("option_iv_snapshots", "call_open_interest", 2**63),  # past a bigint
        ("option_oi_totals", "expiries", None),  # required
        ("option_oi_strikes", "expiries", [["2026-11-20", 1]]),  # by expiry, an object
        ("option_oi_strikes", "band", "0.3"),
        # Values jsonb refuses, nested where the column check can't see them:
        # one would fail its whole batch and stop the restore (#186's review).
        ("option_oi_strikes", "expiries", {"2026-11-20": {"max_pain": float("nan")}}),
        ("option_oi_strikes", "expiries", {"2026-11-20": {"max_pain": float("inf")}}),
        ("option_iv_snapshots", "detail", {"note": "a\u0000b"}),
        ("option_iv_snapshots", "detail", {"a\u0000b": 1}),  # in a key too
        ("option_iv_snapshots", "detail", {"deep": [{"x": float("-inf")}]}),
    ],
)
def test_a_row_with_a_value_of_the_wrong_type_is_skipped_not_restored(table: str, column: str, value: Any) -> None:
    """Inserted, one such value failed its whole batch of 500 and stopped the
    restore (#176's review, #8); read, it's skipped and counted."""
    whole = {"option_iv_snapshots": _snapshot, "option_oi_totals": _totals, "option_oi_strikes": _strikes}[table]("SPY")
    bad = backup.json.dumps({"table": table, "row": {**{k: backup._jsonable(v) for k, v in whole.items()}, column: value}})
    parsed = backup.parse_lines([bad, backup.to_line(table, whole)])
    assert parsed.skipped == 1
    assert len(parsed.rows[table]) == 1


def test_text_that_only_spells_a_nul_is_kept() -> None:
    """jsonb refuses a NUL character, not the six characters that spell
    one: a check on the dumped text refused both (#186's second review)."""
    row = {**_snapshot("SPY"), "detail": {"note": "a\\u0000b"}}
    parsed = backup.parse_lines([backup.to_line("option_iv_snapshots", row)])
    assert parsed.skipped == 0
    assert parsed.rows["option_iv_snapshots"][0]["detail"] == {"note": "a\\u0000b"}


def test_a_whole_number_where_a_price_goes_is_a_price() -> None:
    """JSON writes 100.0 as 100 from some tools; a price of 100 is fine."""
    parsed = backup.parse_lines([backup.to_line("option_iv_snapshots", {**_snapshot("SPY"), "spot": 100})])
    assert parsed.skipped == 0
    assert parsed.rows["option_iv_snapshots"][0]["spot"] == 100.0


def test_a_nullable_column_left_out_or_null_is_fine() -> None:
    row = {k: v for k, v in _snapshot("SPY").items() if k != "next_earnings"}
    parsed = backup.parse_lines([backup.to_line("option_iv_snapshots", row)])
    assert parsed.rows["option_iv_snapshots"][0]["iv90"] is None
    assert "next_earnings" not in parsed.rows["option_iv_snapshots"][0]


def test_reading_drops_a_column_the_table_no_longer_has() -> None:
    line = backup.to_line("option_oi_totals", {**_totals("QQQ"), "retired": 1})
    parsed = backup.parse_lines([line])
    assert parsed.rows["option_oi_totals"] == [_totals("QQQ")]


@pytest.mark.parametrize(
    ("tail", "complete"),
    [([backup.end_line(2)], True), ([], False), ([backup.end_line(3)], False)],
    ids=["ends with its count", "cut short", "count doesn't match"],
)
def test_a_file_cut_short_is_told_apart_from_a_whole_one(tail: list[str], complete: bool) -> None:
    lines = [backup.to_line("option_oi_totals", _totals("QQQ")), backup.to_line("option_oi_totals", _totals("SPY")), *tail]
    assert backup.parse_lines(lines).complete is complete


def test_the_summary_is_counts_only() -> None:
    counts = {"read": 3, "inserted": 1, "already_stored": 2, "skipped": 0}
    assert backup.summary(counts) == "read 3 rows: 1 restored, 2 already stored, 0 lines skipped"


# ── Export and restore, on Postgres ───────────────────────────────────────


async def _store(
    session: AsyncSession, snapshots: list[dict[str, Any]], totals: list[dict[str, Any]], strikes: list[dict[str, Any]] = ()  # type: ignore[assignment]
) -> None:
    session.add_all(
        [OptionIvSnapshot(**row) for row in snapshots]
        + [OptionOiTotal(**row) for row in totals]
        + [OptionOiStrikes(**row) for row in strikes]
    )
    await session.commit()


async def test_an_export_restores_into_an_emptied_table(db_session: AsyncSession) -> None:
    await _store(db_session, [_snapshot("SPY"), _snapshot("NVDA", iv30=0.5)], [_totals("QQQ")])
    lines = [line async for line in backup.export(db_session)]
    assert len(lines) == 3
    await db_session.execute(delete(OptionIvSnapshot))
    await db_session.execute(delete(OptionOiTotal))
    await db_session.commit()

    parsed = backup.parse_lines([*lines, backup.end_line(len(lines))])
    assert parsed.complete
    counts = await backup.restore(db_session, parsed.rows)
    assert counts == {"read": 3, "inserted": 3, "already_stored": 0}
    stored = (await db_session.execute(select(OptionIvSnapshot).order_by(OptionIvSnapshot.symbol))).scalars().all()
    assert [(r.symbol, r.iv30, r.detail["expiries"][0]["forward"]) for r in stored] == [("NVDA", 0.5, 101.2), ("SPY", 0.25, 101.2)]
    assert (await db_session.execute(select(OptionOiTotal.symbol))).scalars().all() == ["QQQ"]


async def test_open_interest_by_strike_comes_back_whole(db_session: AsyncSession) -> None:
    """The walls page's history can't be fetched again either (ADR 0008,
    amended 2026-12-23), so the copy holds it."""
    await _store(db_session, [], [], [_strikes("SPY")])
    lines = [line async for line in backup.export(db_session)]
    await db_session.execute(delete(OptionOiStrikes))
    await db_session.commit()
    parsed = backup.parse_lines([*lines, backup.end_line(len(lines))])
    assert parsed.complete and parsed.skipped == 0
    assert await backup.restore(db_session, parsed.rows) == {"read": 1, "inserted": 1, "already_stored": 0}
    stored = (await db_session.execute(select(OptionOiStrikes))).scalars().one()
    assert {c.name: getattr(stored, c.name) for c in OptionOiStrikes.__table__.columns} == _strikes("SPY")


async def test_open_interest_by_strike_restores_in_smaller_batches(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A session's strikes are about 50 KB for SPY: 500 to a statement
    would be 25 MB, so the table goes in batches of its own."""
    monkeypatch.setattr(backup, "STRIKES_BATCH", 2)
    statements: list[Any] = []
    real = db_session.execute

    async def counting(stmt: Any, *args: Any, **kwargs: Any) -> Any:
        statements.append(stmt)
        return await real(stmt, *args, **kwargs)

    monkeypatch.setattr(db_session, "execute", counting)
    rows = {"option_oi_strikes": [_strikes(s) for s in ("AAPL", "KO", "MSFT", "NVDA", "SPY")]}
    assert (await backup.restore(db_session, rows))["inserted"] == 5
    assert len(statements) == 3


async def test_an_export_goes_oldest_session_first(db_session: AsyncSession) -> None:
    await _store(db_session, [_snapshot("SPY", trade_date=date(2026, 11, 16)), _snapshot("SPY", trade_date=FRIDAY)], [])
    lines = [line async for line in backup.export(db_session)]
    dates = [row["trade_date"] for row in backup.parse_lines(lines).rows["option_iv_snapshots"]]
    assert dates == [FRIDAY, date(2026, 11, 16)]


async def test_a_restore_never_replaces_a_stored_row(db_session: AsyncSession) -> None:
    await _store(db_session, [_snapshot("SPY", iv30=0.15)], [])
    parsed = backup.parse_lines([backup.to_line("option_iv_snapshots", _snapshot("SPY", iv30=0.99))])
    counts = await backup.restore(db_session, parsed.rows)
    assert counts == {"read": 1, "inserted": 0, "already_stored": 1}
    assert (await db_session.execute(select(OptionIvSnapshot.iv30))).scalars().all() == [0.15]


async def test_a_restore_goes_in_batches(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> None:
    """Five rows at two a statement are three statements (#176's review, #14:
    the counts alone would pass with everything in one)."""
    monkeypatch.setattr(backup, "RESTORE_BATCH", 2)
    statements: list[Any] = []
    real = db_session.execute

    async def counting(stmt: Any, *args: Any, **kwargs: Any) -> Any:
        statements.append(stmt)
        return await real(stmt, *args, **kwargs)

    monkeypatch.setattr(db_session, "execute", counting)
    rows = {"option_iv_snapshots": [_snapshot(s) for s in ("AAPL", "KO", "MSFT", "NVDA", "SPY")]}
    counts = await backup.restore(db_session, rows)
    assert counts == {"read": 5, "inserted": 5, "already_stored": 0}
    assert len(statements) == 3


# ── The command ───────────────────────────────────────────────────────────


class _NoDatabase:
    """SessionLocal's stand-in: the command never reaches a database here."""

    async def __aenter__(self) -> object:
        return object()

    async def __aexit__(self, *exc: object) -> None:
        return None


async def test_a_database_error_stops_the_restore_with_its_class_only(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """SQLAlchemy's message quotes the batch's values, symbols included, and
    the symbols are tickers the owner viewed: the command prints counts and
    the error's class, never a row (#186's security review)."""
    from sqlalchemy.exc import DBAPIError

    from app.db import session as db

    path = tmp_path / "iv-history.jsonl"
    path.write_text(backup.to_line("option_iv_snapshots", _snapshot("TSLA")) + "\n" + backup.end_line(1) + "\n", encoding="utf-8")

    async def failing_restore(_session: object, _rows: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
        raise DBAPIError("INSERT INTO option_iv_snapshots ...", {"symbol": "TSLA"}, Exception("connection reset"))

    monkeypatch.setattr(db, "SessionLocal", _NoDatabase)
    monkeypatch.setattr(backup, "restore", failing_restore)
    assert await backup.main(["restore", str(path)]) == 1
    err = capsys.readouterr().err
    assert "DBAPIError" in err
    assert "TSLA" not in err and "INSERT" not in err


@pytest.mark.parametrize(("ends", "code"), [(True, 0), (False, 1)], ids=["whole", "cut short"])
async def test_a_restore_from_a_file_cut_short_exits_non_zero(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch, ends: bool, code: int
) -> None:
    """It restores what it read (each row is whole, and none replaces a stored
    one) and says so, but a script must be able to tell it apart from a whole
    restore (#176's review, #10)."""
    from app.db import session as db

    lines = [backup.to_line("option_oi_totals", _totals("QQQ"))]
    if ends:
        lines.append(backup.end_line(1))
    path = tmp_path / "iv-history.jsonl"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    restored: list[dict[str, Any]] = []

    async def fake_restore(_session: object, rows: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
        restored.append(rows)
        return {"read": 1, "inserted": 1, "already_stored": 0}

    monkeypatch.setattr(db, "SessionLocal", _NoDatabase)
    monkeypatch.setattr(backup, "restore", fake_restore)
    assert await backup.main(["restore", str(path)]) == code
    assert len(restored) == 1  # the rows read go in either way
