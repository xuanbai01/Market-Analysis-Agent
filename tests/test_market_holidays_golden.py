"""NYSE's holidays, held between the backend and the page.

``market_calendar.holidays`` is the backend's rule; the page counts the
sessions left to an expiry (the positions page's odds, the strategy
builder's pre-trade check), so it needs the same days
(``frontend/src/lib/market-calendar.ts``). Stored in a JSON file both test
suites read, as the early closes are.

Regenerate after a deliberate change:
``UPDATE_MARKET_HOLIDAYS_GOLDEN=1 uv run pytest tests/test_market_holidays_golden.py``.
"""
import json
import os
from pathlib import Path

from app.services import market_calendar

GOLDEN = Path(__file__).resolve().parents[1] / "frontend" / "src" / "lib" / "market-holidays.golden.json"
YEARS = range(2020, 2036)


def _holidays() -> dict[str, object]:
    days = sorted(day for year in YEARS for day in market_calendar.holidays(year))
    return {"years": [YEARS.start, YEARS.stop - 1], "days": [day.isoformat() for day in days]}


def test_the_page_has_the_backends_holidays() -> None:
    expected = _holidays()
    if os.environ.get("UPDATE_MARKET_HOLIDAYS_GOLDEN"):
        GOLDEN.write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8")
    assert json.loads(GOLDEN.read_text(encoding="utf-8")) == expected


def test_the_golden_holds_each_kind_of_holiday() -> None:
    days = set(json.loads(GOLDEN.read_text(encoding="utf-8"))["days"])
    assert "2026-04-03" in days  # Good Friday, from Easter
    assert "2026-11-26" in days  # Thanksgiving
    assert "2026-07-03" in days  # the Fourth on a Saturday, observed on the Friday
    assert "2027-12-24" in days  # Christmas on a Saturday, observed on the Friday
    assert "2022-12-31" not in days  # New Year's on a Saturday: no Friday off
    assert "2025-01-09" in days  # a closure outside the rules
