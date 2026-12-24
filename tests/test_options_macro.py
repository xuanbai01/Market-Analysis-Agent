"""The moves the options price over macro events (ADR 0008, amended
2026-12-23): each event's variance from the expiries around it, earlier
events taken out first. Smiles are built from a known model, a per-session
variance plus each event's own, so the right method gets each back."""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta

import pytest

from app.services import macro_calendar as cal
from app.services import market_calendar as mc
from app.services import options_macro as omac
from app.services.options_metrics import Smile

QUOTED_AT = datetime(2026, 12, 23, 16, tzinfo=mc.ET)  # Wednesday's close
PER_SESSION = 0.15**2 / 252
SIGMA = {date(2027, 1, 8): 0.010, date(2027, 1, 13): 0.012, date(2027, 1, 27): 0.009}


def _weekdays(start: date, end: date) -> tuple[date, ...]:
    days, d = [], start
    while d <= end:
        if mc.is_session(d):
            days.append(d)
        d += timedelta(days=1)
    return tuple(days)


LISTED = _weekdays(date(2026, 12, 24), date(2027, 3, 31))  # an expiry every session, as SPY's


def _smile(expiry: date, sigma: dict[date, float] = SIGMA) -> Smile:
    years = mc.years_to_expiry(QUOTED_AT, expiry)
    sessions = mc.sessions_between(QUOTED_AT.date(), expiry)
    w = PER_SESSION * sessions + sum(s**2 for day, s in sigma.items() if expiry >= day)
    return Smile(expiry, years, 600.0, True, 1.0, math.sqrt(w / years), (), ())


def test_the_events_ahead_are_the_calendar_s_within_the_window_and_capped() -> None:
    events = omac.upcoming(QUOTED_AT)
    assert [e.day for e in events][:3] == [date(2027, 1, 8), date(2027, 1, 13), date(2027, 1, 27)]
    assert all((e.day - QUOTED_AT.date()).days <= omac.MAX_EVENT_DAYS for e in events)
    assert len(events) <= omac.MAX_EVENTS


def test_an_event_already_traded_isn_t_ahead() -> None:
    during = datetime(2027, 1, 13, 11, tzinfo=mc.ET)  # CPI came out at 8:30
    assert date(2027, 1, 13) not in [e.day for e in omac.upcoming(during)]


def test_the_expiries_needed_bracket_each_event() -> None:
    events = cal.events_between(date(2027, 1, 8), date(2027, 1, 13))
    assert omac.needed_expiries(LISTED, QUOTED_AT, events) == {
        date(2027, 1, 7), date(2027, 1, 8),  # the jobs report
        date(2027, 1, 12), date(2027, 1, 13),  # CPI
    }


def test_an_event_too_near_for_an_expiry_before_takes_two_after() -> None:
    """Quoted on Monday 11 Jan, CPI on Wednesday: Tuesday's expiry is one
    session out. The first expiry on CPI's day and the first three sessions
    later (Tuesday 19 Jan, past Martin Luther King Day) bracket it."""
    monday = datetime(2027, 1, 11, 16, tzinfo=mc.ET)
    events = cal.events_between(date(2027, 1, 13), date(2027, 1, 13))
    assert omac.needed_expiries(LISTED, monday, events) == {date(2027, 1, 13), date(2027, 1, 19)}


def test_each_event_s_move_comes_back_from_the_smiles() -> None:
    events = cal.events_between(date(2027, 1, 1), date(2027, 1, 31))
    smiles = [_smile(e) for e in sorted(omac.needed_expiries(LISTED, QUOTED_AT, events))]
    moves = omac.macro_moves(smiles, QUOTED_AT, events)
    assert [m.event.day for m in moves] == [date(2027, 1, 8), date(2027, 1, 13), date(2027, 1, 27)]
    for m in moves:
        assert m.move.refused is None
        assert m.move.event_sigma == pytest.approx(SIGMA[m.event.day], rel=1e-9)
        assert m.move.base_vol == pytest.approx(0.15, rel=1e-9)
        assert m.move.implied_move == pytest.approx(math.sqrt(2 / math.pi) * SIGMA[m.event.day], rel=1e-9)


def test_a_refused_event_says_why_and_the_next_still_solves() -> None:
    events = cal.events_between(date(2027, 1, 1), date(2027, 1, 31))
    needed = omac.needed_expiries(LISTED, QUOTED_AT, events)
    smiles = [_smile(e) for e in sorted(needed) if e != date(2027, 1, 8)]  # the jobs report's day isn't read
    moves = {m.event.day: m.move for m in omac.macro_moves(smiles, QUOTED_AT, events)}
    assert moves[date(2027, 1, 8)].refused is not None
    assert moves[date(2027, 1, 27)].event_sigma == pytest.approx(SIGMA[date(2027, 1, 27)], rel=1e-9)


def test_an_event_past_the_window_is_refused_not_guessed() -> None:
    far = cal.events_between(date(2027, 3, 1), date(2027, 3, 31))
    smiles = [_smile(e) for e in LISTED]
    moves = omac.macro_moves(smiles, QUOTED_AT, far)
    assert all(m.move.event_sigma is None and "days out" in (m.move.refused or "") for m in moves)
