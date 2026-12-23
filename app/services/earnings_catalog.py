"""
What fetch_earnings returns, key by key: the history-bearing keys, the
stable list of claim keys, and each key's description, detail and display
unit (ADR 0007). The tool itself is earnings.py.
"""
from __future__ import annotations

from app.schemas.research import ClaimUnit

# ── Stable claim contract ─────────────────────────────────────────────

# History-bearing claims. The frontend renders sparklines next to these;
# the snapshot value matches ``history[-1].value`` by construction.
HISTORY_KEYS: tuple[str, ...] = (
    "eps_actual",
    "eps_estimate",
    "eps_surprise_pct",
)

# All claim keys this tool produces. Ordered for deterministic iteration;
# the agent reads by key, not position.
CLAIM_KEYS: tuple[str, ...] = (
    # Latest-quarter snapshot label.
    "latest_report_date",
    # History-bearing per-quarter metrics.
    *HISTORY_KEYS,
    # Forward consensus (no history — revision drift is noisy).
    "next.report_date",
    "next.eps_estimate",
    "next.revenue_estimate",
    # Computed summaries over the history.
    "last_20q.beat_count",
    "last_20q.avg_surprise_pct",
)


DESCRIPTIONS: dict[str, str] = {
    "latest_report_date": "Most recent earnings report date",
    "eps_actual": "Reported EPS (latest quarter)",
    "eps_estimate": "Consensus EPS estimate (latest quarter, going in)",
    "eps_surprise_pct": "EPS surprise % (latest quarter)",
    "next.report_date": "Next earnings report date (expected)",
    "next.eps_estimate": "Next quarter consensus EPS estimate",
    "next.revenue_estimate": "Next quarter consensus revenue estimate",
    "last_20q.beat_count": (
        "Number of EPS beats over the last 20 quarters (or fewer if"
        " history is shorter)"
    ),
    "last_20q.avg_surprise_pct": (
        "Average EPS surprise (%) over the last 20 quarters of history"
    ),
}


DETAILS: dict[str, str] = {
    "latest_report_date": "earnings_dates index (newest non-null Reported EPS)",
    "eps_actual": "earnings_dates[Reported EPS]",
    "eps_estimate": "earnings_dates[EPS Estimate]",
    "eps_surprise_pct": "earnings_dates[Surprise(%)] (or computed)",
    "next.report_date": (
        "calendar[Earnings Date] when after the latest report,"
        " else the next scheduled row in earnings_dates"
    ),
    "next.eps_estimate": (
        "earnings_estimate[0q].avg (the quarter the next report covers),"
        " else the scheduled row's EPS Estimate"
    ),
    "next.revenue_estimate": "earnings_estimate[0q].revenueAvg",
    "last_20q.beat_count": (
        "computed: count of past quarters with surprise > 0,"
        " capped at last 20"
    ),
    "last_20q.avg_surprise_pct": (
        "computed: mean of past quarters' non-null surprises, capped at last 20"
    ),
}

# Display units (ADR 0007): the synthesis prompt prints values the way the
# reader sees them ("$0.89", "7.74%") instead of raw floats like 0.89071.
# Surprise percentages are already percent-form.
UNITS: dict[str, ClaimUnit] = {
    "latest_report_date": "date",
    "eps_actual": "usd_per_share",
    "eps_estimate": "usd_per_share",
    "eps_surprise_pct": "percent",
    "next.report_date": "date",
    "next.eps_estimate": "usd_per_share",
    "next.revenue_estimate": "usd",
    "last_20q.beat_count": "count",
    "last_20q.avg_surprise_pct": "percent",
}
assert set(UNITS) == set(CLAIM_KEYS), "every earnings claim needs a display unit"
