"""The walls page's open interest by strike (ADR 0008, amended 2026-12-23):
a stored session's row read back, store faked. The route and the table
together are in test_options_snapshot_store.py."""
from __future__ import annotations

from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any

import pytest

from app.services import options_open_interest as ooi

FRIDAY = date(2026, 11, 13)


def _expiry(strike: float, max_pain: float | None = 100.0) -> dict[str, Any]:
    return {"call_open_interest": 3, "put_open_interest": 4, "max_pain": max_pain, "strikes": [strike], "calls": [1], "puts": [2]}


class _Store:
    def __init__(self, rows: dict[tuple[str, date], Any]) -> None:
        self.rows = rows
        self.asked: list[tuple[str, date]] = []

    async def strike_sessions(self, _session: Any, symbol: str, limit: int) -> list[date]:
        assert limit == ooi.SESSIONS_LISTED
        return sorted((d for s, d in self.rows if s == symbol), reverse=True)

    async def strikes_row(self, _session: Any, symbol: str, trade_date: date) -> Any:
        self.asked.append((symbol, trade_date))
        return self.rows.get((symbol, trade_date))


def _row(trade_date: date, expiries: dict[str, Any], spot: float = 100.0) -> Any:
    return SimpleNamespace(
        symbol="SPY", trade_date=trade_date, as_of=datetime(2026, 11, 13, 21, tzinfo=UTC), spot=spot, band=0.3, expiries=expiries
    )


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> _Store:
    thursday = date(2026, 11, 12)
    s = _Store({
        ("SPY", FRIDAY): _row(FRIDAY, {"2026-12-18": _expiry(110.0, None), "2026-11-16": _expiry(100.0)}, spot=101.0),
        ("SPY", thursday): _row(thursday, {"2026-11-13": _expiry(99.0)}, spot=99.0),
    })
    monkeypatch.setattr(ooi.store, "strike_sessions", s.strike_sessions)
    monkeypatch.setattr(ooi.store, "strikes_row", s.strikes_row)
    return s


async def test_the_latest_session_by_default_nearest_expiry_first(store: _Store) -> None:
    got = await ooi.open_interest(None, "SPY")  # type: ignore[arg-type]
    assert store.asked == [("SPY", FRIDAY)]
    assert (got.trade_date, got.spot, got.sessions) == (FRIDAY, 101.0, [FRIDAY, date(2026, 11, 12)])
    assert [(e.expiry, e.days, e.max_pain) for e in got.expiries] == [
        (date(2026, 11, 16), 3, 100.0),
        (date(2026, 12, 18), 35, None),
    ]
    assert (got.expiries[0].strikes, got.expiries[0].calls, got.expiries[0].puts) == ([100.0], [1], [2])


async def test_an_older_session_on_request(store: _Store) -> None:
    got = await ooi.open_interest(None, "SPY", date(2026, 11, 12))  # type: ignore[arg-type]
    assert got.spot == 99.0 and [e.days for e in got.expiries] == [1]


@pytest.mark.parametrize(("symbol", "day"), [("QQQ", None), ("SPY", date(2026, 11, 10))])
async def test_nothing_stored_is_not_stored(store: _Store, symbol: str, day: date | None) -> None:
    with pytest.raises(ooi.NotStored):
        await ooi.open_interest(None, symbol, day)  # type: ignore[arg-type]


async def test_a_malformed_expiry_is_skipped_not_the_whole_session(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """The nightly run writes these rows whole; a hand-edited or corrupted
    backup could restore one that isn't. Each bad expiry is left out with a
    warning (counts only), rather than the session answering 503 for good
    (#186's reviews)."""
    bad = {
        "2026-11-20": {**_expiry(105.0), "calls": [1, 2]},  # lists out of step
        "Friday": _expiry(106.0),  # a key that isn't a date
        "2026-11-27": [1, 2],  # not an object
        "2026-12-04": {**_expiry(107.0), "days": 9},  # a key the server sets
        "2026-12-11": {**_expiry(108.0), "calls": ["many"]},  # a count that isn't one
    }
    s = _Store({("SPY", FRIDAY): _row(FRIDAY, {"2026-11-16": _expiry(100.0), **bad})})
    monkeypatch.setattr(ooi.store, "strike_sessions", s.strike_sessions)
    monkeypatch.setattr(ooi.store, "strikes_row", s.strikes_row)
    with caplog.at_level("WARNING", logger=ooi.__name__):
        got = await ooi.open_interest(None, "SPY")  # type: ignore[arg-type]
    assert [e.expiry for e in got.expiries] == [date(2026, 11, 16)]
    assert [r.getMessage() for r in caplog.records] == [
        "open interest by strike: 5 malformed expiries left out of SPY's 2026-11-13 session"
    ]


def test_the_three_lists_must_line_up() -> None:
    from pydantic import ValidationError

    from app.schemas.options import ExpiryOpenInterest

    fields = {"expiry": date(2026, 11, 20), "days": 7, "call_open_interest": 1, "put_open_interest": 1, "max_pain": None}
    with pytest.raises(ValidationError, match="line up"):
        ExpiryOpenInterest(**fields, strikes=[100.0, 105.0], calls=[1, 2], puts=[1])
    ExpiryOpenInterest(**fields, strikes=[100.0], calls=[1], puts=[0])
