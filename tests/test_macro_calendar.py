"""The macro calendar (ADR 0008, amended 2026-12-23): CPI and the jobs
report from BLS's 2027 schedule, the FOMC's decisions from the Fed's
calendar, each read verbatim from the publisher on 2026-12-23. A typo in a
date fails here."""
from __future__ import annotations

from datetime import date

from app.services import macro_calendar as cal
from app.services import market_calendar as mc


def test_every_event_falls_on_a_session() -> None:
    for day in (*cal.CPI, *cal.JOBS, *cal.FOMC):
        assert mc.is_session(day), day


def test_bls_lists_twelve_of_each_for_2027() -> None:
    assert len([d for d in cal.CPI if d.year == 2027]) == 12
    assert len([d for d in cal.JOBS if d.year == 2027]) == 12
    assert all(d.weekday() == 4 for d in cal.JOBS)  # the Employment Situation comes out on a Friday
    assert cal.CPI[0] == date(2027, 1, 13) and cal.JOBS[0] == date(2027, 1, 8)


def test_the_fed_decides_on_the_meeting_s_last_day() -> None:
    # Every 2026 and 2027 meeting runs Tuesday to Wednesday; the statement is Wednesday's.
    assert all(d.weekday() == 2 for d in cal.FOMC)
    assert date(2027, 1, 27) in cal.FOMC and date(2027, 11, 17) in cal.FOMC
    assert len([d for d in cal.FOMC if d.year == 2027]) == 8


def test_the_calendar_says_how_far_every_list_reaches() -> None:
    """Stated, not the latest date of any one list: a year added to one list
    alone mustn't claim the others cover it (the security review)."""
    assert cal.THROUGH == date(2027, 12, 31)
    assert all(d <= cal.THROUGH for d in (*cal.CPI, *cal.JOBS, *cal.FOMC))
    for days in (cal.CPI, cal.JOBS):
        assert any(d.year == cal.THROUGH.year and d.month == 12 for d in days)  # BLS's December is in


def test_events_between_come_in_order_with_their_kinds() -> None:
    events = cal.events_between(date(2027, 1, 1), date(2027, 1, 31))
    assert [(e.day, e.kinds) for e in events] == [
        (date(2027, 1, 8), ("jobs",)),
        (date(2027, 1, 13), ("cpi",)),
        (date(2027, 1, 27), ("fomc",)),
    ]
    assert events[0].label == "Jobs report" and events[2].label == "FOMC decision"


def test_events_on_one_day_are_one_event(monkeypatch: object) -> None:
    import pytest

    mp = pytest.MonkeyPatch()
    try:
        mp.setattr(cal, "CPI", (date(2027, 1, 27),))
        events = cal.events_between(date(2027, 1, 20), date(2027, 1, 31))
        assert [(e.day, e.kinds, e.label) for e in events] == [(date(2027, 1, 27), ("cpi", "fomc"), "CPI and FOMC decision")]
    finally:
        mp.undo()


def test_the_bounds_are_inclusive() -> None:
    assert [e.day for e in cal.events_between(date(2027, 1, 8), date(2027, 1, 13))] == [date(2027, 1, 8), date(2027, 1, 13)]
    assert cal.events_between(date(2028, 6, 1), date(2028, 6, 30)) == []
