"""
The macro calendar (ADR 0008, amended 2026-12-23): the scheduled days an
index ETF moves on without an earnings report. Kept in code from the
publishers' own schedules, like ``market_calendar.UNSCHEDULED_CLOSURES``,
since FRED's release pages list past releases only.

- **CPI** and the **Employment Situation**: BLS's 2027 schedule
  (bls.gov/schedule/2027, last modified 2026-11-09), 8:30 am ET, before
  the open.
- **FOMC decisions**: the Fed's calendar (federalreserve.gov, "Last
  Update: December 09, 2026"), the statement at 2:00 pm ET on each
  meeting's last day. The Fed marks each date tentative until the meeting
  before it confirms it.

Every date here was read verbatim from those pages on 2026-12-23. Each
event reacts in its own session. Add the next year when BLS posts it (each
autumn) and the Fed (each summer), and move a release that's rescheduled
(a shutdown, a Fed change). The page says how far the calendar reaches
(``THROUGH``).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, time
from typing import Literal

Kind = Literal["cpi", "jobs", "fomc"]

# BLS, Consumer Price Index releases for 2027 (the month before each).
CPI: tuple[date, ...] = (
    date(2027, 1, 13), date(2027, 2, 11), date(2027, 3, 10), date(2027, 4, 13),
    date(2027, 5, 12), date(2027, 6, 10), date(2027, 7, 14), date(2027, 8, 11),
    date(2027, 9, 14), date(2027, 10, 14), date(2027, 11, 10), date(2027, 12, 10),
)

# BLS, Employment Situation releases for 2027.
JOBS: tuple[date, ...] = (
    date(2027, 1, 8), date(2027, 2, 5), date(2027, 3, 5), date(2027, 4, 2),
    date(2027, 5, 7), date(2027, 6, 4), date(2027, 7, 2), date(2027, 8, 6),
    date(2027, 9, 3), date(2027, 10, 8), date(2027, 11, 5), date(2027, 12, 3),
)

# The Fed, each meeting's last day (the statement's). 2027's October meeting
# is printed as a "Monetary Policy Strategy Meeting".
FOMC: tuple[date, ...] = (
    date(2026, 1, 28), date(2026, 3, 18), date(2026, 4, 29), date(2026, 6, 17),
    date(2026, 7, 29), date(2026, 9, 16), date(2026, 10, 28), date(2026, 12, 9),
    date(2027, 1, 27), date(2027, 3, 17), date(2027, 4, 28), date(2027, 6, 9),
    date(2027, 7, 28), date(2027, 9, 15), date(2027, 10, 27), date(2027, 11, 17),
)

LABELS: dict[Kind, str] = {"cpi": "CPI", "jobs": "Jobs report", "fomc": "FOMC decision"}
# When each comes out, New York time: BLS before the open, the Fed at 2:00 pm.
RELEASES: dict[Kind, time] = {"cpi": time(8, 30), "jobs": time(8, 30), "fomc": time(14, 0)}
# As a sentence names one: "no listed expiry after the CPI release".
SUBJECTS: dict[Kind, str] = {"cpi": "CPI release", "jobs": "jobs report", "fomc": "FOMC decision"}
ORDER: tuple[Kind, ...] = ("cpi", "jobs", "fomc")  # within a day, as the releases come out


# The last day every list is complete through: BLS's and the Fed's 2027.
# Stated rather than taken from the latest date, so a year added to one
# list alone can't claim the others cover it. Move it when all three do.
THROUGH = date(2027, 12, 31)


@dataclass(frozen=True)
class MacroEvent:
    """One day's scheduled releases; more than one is one event."""

    day: date
    kinds: tuple[Kind, ...]

    @property
    def label(self) -> str:
        return " and ".join(LABELS[k] for k in self.kinds)

    @property
    def subject(self) -> str:
        return "the " + " and ".join(SUBJECTS[k] for k in self.kinds)

    @property
    def release(self) -> time:
        """When the day's first release comes out, New York time."""
        return min(RELEASES[k] for k in self.kinds)


def events_between(start: date, end: date) -> list[MacroEvent]:
    """The scheduled days from ``start`` to ``end``, both included, in order."""
    by_day: dict[date, list[Kind]] = {}
    for kind, days in (("cpi", CPI), ("jobs", JOBS), ("fomc", FOMC)):
        for day in days:
            if start <= day <= end:
                by_day.setdefault(day, []).append(kind)  # type: ignore[arg-type]
    return [MacroEvent(day, tuple(k for k in ORDER if k in kinds)) for day, kinds in sorted(by_day.items())]
