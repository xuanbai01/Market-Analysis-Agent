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
    """The jobs report's expiry prices less than the one before it: no
    variance left for the report, so it's refused, adds nothing to the
    events after it, and they still come back."""
    events = cal.events_between(date(2027, 1, 1), date(2027, 1, 31))
    quiet = {day: s for day, s in SIGMA.items() if day != date(2027, 1, 8)}
    smiles = [_smile(e, quiet) for e in sorted(omac.needed_expiries(LISTED, QUOTED_AT, events))]
    smiles = [s if s.expiry != date(2027, 1, 8) else Smile(s.expiry, s.years, 600.0, True, 1.0, s.atm_vol * 0.9, (), ()) for s in smiles]
    moves = {m.event.day: m.move for m in omac.macro_moves(smiles, QUOTED_AT, events)}
    assert moves[date(2027, 1, 8)].event_sigma is None
    assert moves[date(2027, 1, 8)].refused == "the expiries leave no variance for the jobs report"
    assert moves[date(2027, 1, 13)].event_sigma == pytest.approx(SIGMA[date(2027, 1, 13)], rel=1e-9)
    assert moves[date(2027, 1, 27)].event_sigma == pytest.approx(SIGMA[date(2027, 1, 27)], rel=1e-9)


def test_an_event_past_the_window_is_refused_not_guessed() -> None:
    far = cal.events_between(date(2027, 3, 1), date(2027, 3, 31))
    smiles = [_smile(e) for e in LISTED]
    moves = omac.macro_moves(smiles, QUOTED_AT, far)
    assert all(m.move.event_sigma is None and "days out" in (m.move.refused or "") for m in moves)


# ── the service ─────────────────────────────────────────────────────────


async def test_the_service_reads_the_events_expiries_and_solves_each(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import options_report as orp

    asked: list[set[date]] = []

    async def read_batch(_session: object, symbol: str, pick: object, *, now: object = None, track: bool = True) -> orp.ChainRead:
        wanted = pick(LISTED, QUOTED_AT)  # type: ignore[operator]
        asked.append(wanted)
        return orp.ChainRead(quoted_at=QUOTED_AT, spot=600.0, listed=LISTED, smiles={d: _smile(d) for d in wanted})

    monkeypatch.setattr(omac.orp, "read_batch", read_batch)
    result = await omac.get_macro(None, "SPY")  # type: ignore[arg-type]
    assert asked and asked[0] == omac.needed_expiries(LISTED, QUOTED_AT, omac.upcoming(QUOTED_AT))
    assert result.symbol == "SPY" and result.spot == 600.0 and result.calendar_through == cal.THROUGH
    first = result.events[0]
    assert (first.day, first.kinds, first.label) == (date(2027, 1, 8), ["jobs"], "Jobs report")
    assert first.event_sigma == pytest.approx(0.010, rel=1e-9) and first.refused is None
    assert first.expiries == [date(2027, 1, 7), date(2027, 1, 8)]


async def test_a_refusal_names_the_event_in_words(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import options_report as orp

    async def read_batch(*_a: object, **_k: object) -> orp.ChainRead:
        return orp.ChainRead(quoted_at=QUOTED_AT, spot=600.0, listed=(), smiles={})

    monkeypatch.setattr(omac.orp, "read_batch", read_batch)
    result = await omac.get_macro(None, "SPY")  # type: ignore[arg-type]
    assert result.events[0].refused == "no listed expiry after the jobs report"
    assert result.events[1].refused == "no listed expiry after the CPI release"


def test_events_the_listed_expiries_can_t_separate_are_refused_naming_each_other() -> None:
    """A month out SPY lists weeklies and monthlies only: on 23 Dec 2026 the
    jobs report on 5 Feb and CPI on 11 Feb both sit between the 29 Jan and
    19 Feb expiries. Solved anyway, the jobs report took both moves (live,
    2026-12-23); each is refused instead, naming the other."""
    events = [e for e in cal.events_between(date(2027, 1, 1), date(2027, 2, 15))]
    sparse = tuple(d for d in LISTED if d <= date(2027, 1, 29) or d in (date(2027, 2, 19), date(2027, 2, 26)))
    sigma = {**SIGMA, date(2027, 2, 5): 0.011, date(2027, 2, 11): 0.012}
    smiles = [_smile(d, sigma) for d in sparse]
    moves = {m.event.day: m.move for m in omac.macro_moves(smiles, QUOTED_AT, events)}
    assert moves[date(2027, 1, 27)].event_sigma == pytest.approx(SIGMA[date(2027, 1, 27)], rel=1e-9)  # still separable
    assert moves[date(2027, 2, 5)].event_sigma is None
    assert moves[date(2027, 2, 5)].refused == "the listed expiries don't separate it from the CPI release on Feb 11"
    assert moves[date(2027, 2, 11)].event_sigma is None
    assert moves[date(2027, 2, 11)].refused == "the listed expiries don't separate it from the jobs report on Feb 5"


def test_an_earlier_event_already_solved_doesn_t_stop_the_next() -> None:
    """The 13 Jan CPI sits inside the expiry before the 27 Jan decision only
    as a solved event, taken out: the decision still solves."""
    events = cal.events_between(date(2027, 1, 1), date(2027, 1, 31))
    smiles = [_smile(d) for d in LISTED if d not in (date(2027, 1, 26),)]  # the decision's before is the 25th
    moves = {m.event.day: m.move for m in omac.macro_moves(smiles, QUOTED_AT, events)}
    assert moves[date(2027, 1, 27)].event_sigma == pytest.approx(SIGMA[date(2027, 1, 27)], rel=1e-9)


def test_an_event_past_the_cap_still_stops_one_it_shares_expiries_with() -> None:
    """The cap limits which events are solved, not which ones the check for
    shared expiries sees: a 7th event inside the 6th's expiries would else
    pass as part of its move (the route's security review)."""
    solved = cal.events_between(date(2027, 1, 27), date(2027, 1, 27))  # the decision, as if 6th
    seventh = cal.MacroEvent(date(2027, 1, 28), ("cpi",))
    sparse = tuple(d for d in LISTED if d <= date(2027, 1, 22) or d >= date(2027, 1, 29))
    smiles = [_smile(d, {**SIGMA, date(2027, 1, 28): 0.012}) for d in sparse]
    alone = omac.macro_moves(smiles, QUOTED_AT, solved)
    assert alone[0].move.refused is None  # blind to the 28th
    seen = omac.macro_moves(smiles, QUOTED_AT, solved, others=[*solved, seventh])
    assert seen[0].move.refused == "the listed expiries don't separate it from the CPI release on Jan 28"


def test_the_window_s_events_beyond_the_cap_are_kept_for_the_check() -> None:
    every = omac.in_window(datetime(2027, 4, 12, 16, tzinfo=mc.ET))
    assert len(every) > omac.MAX_EVENTS
    assert omac.upcoming(datetime(2027, 4, 12, 16, tzinfo=mc.ET)) == every[: omac.MAX_EVENTS]


async def test_a_batch_yahoo_didn_t_answer_is_said_once_not_per_event(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import options_report as orp

    async def read_batch(*_a: object, **_k: object) -> orp.ChainRead:
        return orp.ChainRead(quoted_at=QUOTED_AT, spot=600.0, listed=LISTED, smiles={}, unavailable="Yahoo didn't answer; try again in a few minutes")

    monkeypatch.setattr(omac.orp, "read_batch", read_batch)
    result = await omac.get_macro(None, "SPY")  # type: ignore[arg-type]
    assert result.unavailable == "Yahoo didn't answer; try again in a few minutes"
    assert result.events and all(e.implied_move is None for e in result.events)


def test_an_fomc_decision_later_today_is_listed_and_refused_not_dropped() -> None:
    """At 10:45 on a decision day the 2:00 pm statement is still ahead and
    priced in every expiry, but there's no expiry before it to read it
    from (the security review): it's listed, refused with that reason."""
    morning = datetime(2027, 1, 27, 10, 45, tzinfo=mc.ET)
    events = omac.upcoming(morning)
    assert events[0].day == date(2027, 1, 27)
    smiles = [_smile(d) for d in LISTED if d >= date(2027, 1, 27)]
    first = omac.macro_moves(smiles, morning, events)[0]
    assert first.move.event_sigma is None
    assert first.move.refused == "the FOMC decision comes out today at 2:00 pm ET, with no expiry before it to read it from"
    afternoon = datetime(2027, 1, 27, 14, 30, tzinfo=mc.ET)
    assert date(2027, 1, 27) not in [e.day for e in omac.upcoming(afternoon)]


def test_cpi_on_its_own_morning_has_already_come_out() -> None:
    assert date(2027, 1, 13) not in [e.day for e in omac.upcoming(datetime(2027, 1, 13, 9, 0, tzinfo=mc.ET))]


def test_no_expiry_past_the_window_is_read() -> None:
    """event_move refuses a first expiry after the event more than 60 days
    out, so reading one would spend a Yahoo call for nothing."""
    sparse = (date(2027, 1, 7), date(2027, 3, 19))  # nothing after the jobs report within 60 days
    events = cal.events_between(date(2027, 1, 8), date(2027, 1, 8))
    assert omac.needed_expiries(sparse, QUOTED_AT, events) == set()
