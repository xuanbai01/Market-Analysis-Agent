"""NYSE's 1 pm closes, held between the backend and the page.

``market_calendar.early_closes`` is the backend's rule; the trades journal's
"What works" buckets a fill by the session it came in, so the page needs the
same days (``frontend/src/lib/market-calendar.ts``). The days are stored in
a JSON file both test suites read, as the strategy builder's figures are.

Regenerate after a deliberate change:
``UPDATE_EARLY_CLOSES_GOLDEN=1 uv run pytest tests/test_early_closes_golden.py``.
"""
import json
import os
from pathlib import Path

from app.services import market_calendar

GOLDEN = Path(__file__).resolve().parents[1] / "frontend" / "src" / "lib" / "early-closes.golden.json"
YEARS = range(2020, 2036)


def _early_closes() -> dict[str, object]:
    days = sorted(day for year in YEARS for day in market_calendar.early_closes(year))
    return {"years": [YEARS.start, YEARS.stop - 1], "days": [day.isoformat() for day in days]}


def test_the_page_has_the_backends_early_closes() -> None:
    expected = _early_closes()
    if os.environ.get("UPDATE_EARLY_CLOSES_GOLDEN"):
        GOLDEN.write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8")
    assert json.loads(GOLDEN.read_text(encoding="utf-8")) == expected


def test_the_golden_holds_each_kind_of_half_day() -> None:
    days = set(json.loads(GOLDEN.read_text(encoding="utf-8"))["days"])
    assert "2025-07-03" in days  # a Thursday
    assert "2026-07-03" not in days  # a Friday: the observed Fourth of July
    assert "2026-11-27" in days  # the day after Thanksgiving
    assert "2026-12-24" in days  # a Thursday
    assert "2027-12-24" not in days  # a Friday: the observed Christmas
