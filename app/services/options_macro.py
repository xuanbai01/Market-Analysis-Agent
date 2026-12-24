"""
The moves options price over the macro calendar (ADR 0008, amended
2026-12-23): CPI, the jobs report and the FOMC's decisions, for an index
ETF that has no earnings report (SPY, QQQ).

Each event is solved by the earnings method (``options_earnings.event_move``):
the last expiry before its session and the first that includes it, or two
after it when the one before is too near. SPY and QQQ list an expiry every
weekday, so the pair is usually one session apart.

Events are read in date order, and each one's variance is taken out of the
expiries after it before the next is solved: a CPI release a few sessions
before an FOMC decision would otherwise swell the base variance behind the
decision and shrink it. An event that can't be solved contributes nothing
to the ones after it, and says why it was refused.
"""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.options import MacroEventMove, MacroMoves
from app.services import market_calendar as mc
from app.services import options_report as orp
from app.services.macro_calendar import THROUGH, MacroEvent, events_between
from app.services.options_earnings import MAX_EVENT_DAYS, MIN_SESSIONS, EventMove, event_move
from app.services.options_metrics import Smile

MAX_EVENTS = 6  # about two months of CPI, jobs and the Fed; each costs a Yahoo call or two


@dataclass(frozen=True)
class MacroMove:
    event: MacroEvent
    move: EventMove


def upcoming(quoted_at: datetime) -> list[MacroEvent]:
    """The calendar's events after the quote's session, within
    MAX_EVENT_DAYS calendar days, the first MAX_EVENTS."""
    today = quoted_at.astimezone(mc.ET).date()
    end = date.fromordinal(today.toordinal() + MAX_EVENT_DAYS)
    return [e for e in events_between(today, end) if e.day > today][:MAX_EVENTS]


def needed_expiries(listed: Sequence[date], quoted_at: datetime, events: Sequence[MacroEvent]) -> set[date]:
    """The expiries ``event_move`` reads for each event: the last before its
    session when it's MIN_SESSIONS out, with the first that includes it;
    otherwise that first one and the next at least MIN_SESSIONS later."""
    today = quoted_at.astimezone(mc.ET).date()
    needed: set[date] = set()
    for event in events:
        before = [d for d in listed if d < event.day]
        after = [d for d in listed if d >= event.day]
        if not after:
            continue
        if before and mc.sessions_between(today, before[-1]) >= MIN_SESSIONS:
            needed.update((before[-1], after[0]))
            continue
        later = next((d for d in after[1:] if mc.sessions_between(after[0], d) >= MIN_SESSIONS), None)
        needed.update(d for d in (after[0], later) if d is not None)
    return needed


def _sharing(
    event: MacroEvent, move: EventMove, others: Sequence[MacroEvent], known: dict[date, float], today: date
) -> MacroEvent | None:
    """Another event, not solved, between the expiries the move is read
    from: its variance would be counted as this one's (a month out SPY lists
    weeklies only, so two events can sit between one pair). From the expiry
    before to the one after; with two after, from today to the second. One
    before the bracket only spreads over the base sessions, as in the
    earnings method."""
    if not move.expiries:
        return None
    start = move.expiries[0] if move.method == "before_and_after" else today
    end = max(move.expiries)
    return next((o for o in others if o.day != event.day and o.day not in known and start < o.day <= end), None)


def macro_moves(smiles: Sequence[Smile], quoted_at: datetime, events: Sequence[MacroEvent]) -> list[MacroMove]:
    """Each event's move, in date order, the ones before it taken out. An
    event whose expiries also span one not solved is refused, naming it."""
    ordered = sorted(events, key=lambda e: e.day)
    known: dict[date, float] = {}
    moves: list[MacroMove] = []
    for event in ordered:
        move = event_move(smiles, quoted_at, (event.day, event.day), estimated=False, known=known, subject=event.subject)
        other = _sharing(event, move, ordered, known, quoted_at.astimezone(mc.ET).date()) if move.event_sigma is not None else None
        if other is not None:
            when = f"{other.day:%b} {other.day.day}"
            move = EventMove(None, None, None, None, f"the listed expiries don't separate it from {other.subject} on {when}", ())
        if move.event_sigma is not None:
            known[event.day] = move.event_sigma**2
        moves.append(MacroMove(event, move))
    return moves


def _pick(listed: tuple[date, ...], quoted_at: datetime) -> set[date]:
    return needed_expiries(listed, quoted_at, upcoming(quoted_at))


def has_macro(symbol: str) -> bool:
    """Whether ``get_macro`` can answer without asking Yahoo."""
    return orp.has_expiries(symbol, _pick)


async def get_macro(session: AsyncSession, symbol: str, *, now: datetime | None = None, track: bool = True) -> MacroMoves:
    """The events ahead and each one's move, on the report's cached build
    with the expiries around each event read into it."""
    read = await orp.smiles_with(session, symbol, _pick, now=now, track=track)
    moves = macro_moves(list(read.smiles.values()), read.quoted_at, upcoming(read.quoted_at))
    return MacroMoves(
        symbol=symbol,
        quoted_at=read.quoted_at,
        spot=read.spot,
        events=[
            MacroEventMove(
                day=m.event.day, kinds=list(m.event.kinds), label=m.event.label,
                implied_move=m.move.implied_move, event_sigma=m.move.event_sigma, base_vol=m.move.base_vol,
                method=m.move.method,  # type: ignore[arg-type]  # event_move's two
                refused=m.move.refused, expiries=list(m.move.expiries),
            )
            for m in moves
        ],
        calendar_through=THROUGH,
    )
