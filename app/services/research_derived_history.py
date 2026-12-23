"""
Derived claims against the company's own past and from its insiders:
ten-year growth from SEC filings, today's multiples against their own
year-end history, and insider buying and selling against the shares
outstanding. Same rules as ``research_derived`` (ADR 0007).
"""
from __future__ import annotations

from statistics import median
from typing import Any

from app.schemas.research import Claim
from app.services.research_derived_inputs import (
    Claims,
    claims_of,
    derived_claim,
    gap_to_median,
    history_of,
    is_bank_claims,
    number_of,
    ratio_of,
    ttm_of,
)

# ── Long-term growth (SEC annual history, 2026-11) ───────────────────

_ANNUAL_LABELS = {
    "revenue_per_share_annual": "Revenue per share",
    "operating_income_per_share_annual": "Operating income per share",
    "fcf_per_share_annual": "Free cash flow per share",
    "eps_diluted_annual": "Diluted EPS",
}
# Fewer annual points than this is too short a span to call a trend.
MIN_ANNUAL_POINTS = 5


def long_term_growth_claims(annual: Any, fundamentals: Any) -> list[Claim]:
    """Compound annual growth of each annual per-share series between its
    first and last named years ("Revenue per share, compound annual
    growth, 2015 → 2025"). Only over positive endpoints and at least
    ``MIN_ANNUAL_POINTS`` years; banks skip free cash flow."""
    a = claims_of(annual)
    bank = is_bank_claims(claims_of(fundamentals))
    out: list[Claim] = []
    for key, label in _ANNUAL_LABELS.items():
        if bank and key == "fcf_per_share_annual":
            continue
        points = history_of(a, key)
        if len(points) < MIN_ANNUAL_POINTS:
            continue
        first, last = points[0], points[-1]
        years = int(last.period) - int(first.period)
        if years <= 0 or first.value <= 0 or last.value <= 0:
            continue
        out.append(derived_claim(
            f"{label}, compound annual growth, {first.period} → {last.period}",
            (last.value / first.value) ** (1 / years) - 1,
            "fraction",
            f"({key}[{last.period}] ÷ {key}[{first.period}])^(1/{years}) − 1",
            a,
        ))
    return out


# ── Valuation against the company's own history ──────────────────────

# (year-end series, today's multiple as the prose names it, name in "median …")
_OWN_HISTORY: tuple[tuple[str, str, str], ...] = (
    ("pe_annual", "Trailing P/E", "P/E"),
    ("ps_annual", "Price-to-sales", "price-to-sales"),
    ("pfcf_annual", "Price-to-free-cash-flow", "price-to-free-cash-flow"),
)


def _trailing_price_to_fcf(f: Claims) -> float | None:
    """Today's price over trailing free cash flow per share, as
    price-to-sales ÷ the trailing FCF margin. None for a bank or when
    trailing free cash flow isn't positive."""
    if is_bank_claims(f):
        return None
    margin = ratio_of(ttm_of(f, "fcf_per_share"), ttm_of(f, "revenue_per_share"))
    price_to_sales = number_of(f, "p_s")
    if margin is None or margin <= 0 or price_to_sales is None or price_to_sales <= 0:
        return None
    return price_to_sales / margin


def valuation_history_claims(fundamentals: Any, annual: Any) -> list[Claim]:
    """Today's multiples against the company's own fiscal year-ends
    (``valuation_history.py``): the median of each year-end series, and
    today's trailing multiple as a premium or discount to it. A median
    needs ``MIN_ANNUAL_POINTS`` year-ends; a loss today drops the
    comparison and keeps the median.

    The year-end points are fiscal-year figures and today's are trailing
    twelve months, which the descriptions say. The median says it is not
    today's figure, and the comparison carries both figures and the
    direction in words (``gap_to_median``).
    """
    f, a = claims_of(fundamentals), claims_of(annual)
    out: list[Claim] = []

    price_to_fcf = _trailing_price_to_fcf(f)
    if price_to_fcf is not None:
        out.append(derived_claim(
            "Price-to-free-cash-flow (trailing 12 months)",
            price_to_fcf,
            "ratio",
            "p_s ÷ (Σ4Q fcf_per_share / Σ4Q revenue_per_share)",
            f,
        ))

    today = {"pe_annual": number_of(f, "trailing_pe"), "ps_annual": number_of(f, "p_s"), "pfcf_annual": price_to_fcf}
    bank = is_bank_claims(f)
    for key, today_label, median_label in _OWN_HISTORY:
        points = history_of(a, key)
        if len(points) < MIN_ANNUAL_POINTS or (bank and key == "pfcf_annual"):
            continue
        mid = median(p.value for p in points)
        span = f"{len(points)} fiscal year-ends ({points[0].period}–{points[-1].period})"
        out.append(derived_claim(
            f"Median {median_label} across {span}: the company's own norm, not today's multiple",
            mid,
            "ratio",
            f"median({key})",
            a,
        ))
        now = today[key]
        if now is not None and now > 0 and mid > 0:
            gap = now / mid - 1
            out.append(derived_claim(
                f"{today_label} vs its own median of {mid:.2f} across {span}: {gap_to_median(now, gap, 'median')}",
                gap,
                "fraction",
                f"today's trailing multiple ÷ median({key}) − 1",
                f,
                a,
            ))
    return out


# ── Insider activity ─────────────────────────────────────────────────

_INSIDER_SHARES = (
    ("sell_dollars", "Officer and director sales as a share of market cap, last 6 months"),
    ("buy_dollars", "Officer and director purchases as a share of market cap, last 6 months"),
)


def insider_claims(insider: Any, fundamentals: Any) -> list[Claim]:
    """Insider dollars as a share of market cap: $1.4B sold reads as a
    lot until it is 0.03% of a $4T company. Only for a direction that had
    trades."""
    i, f = claims_of(insider), claims_of(fundamentals)
    out: list[Claim] = []
    for key, label in _INSIDER_SHARES:
        share = ratio_of(number_of(i, key), number_of(f, "market_cap"))
        if share is not None and share > 0:
            out.append(derived_claim(label, share, "fraction", f"{key} ÷ market_cap", i, f))
    return out

