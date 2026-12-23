"""
Derived comparison claims — the "so what" inputs for the synthesis call.

ADR 0007. The data tools return levels ("operating margin 33.4%"). Prose
that interprets needs comparisons: change over time, gap to peers, one
metric against another. If the model computed those itself the numbers
would match no claim and fail the factuality rubric, so they are
computed here, deterministically, and added to each section as ordinary
claims sourced ``computed.analytics`` with the formula in
``Source.detail``.

Rules every function follows:

- **Emit only what is meaningful.** Missing inputs, too little history,
  or a zero/negative denominator → no claim (never a None-valued one).
- **State the basis.** TTM figures sum the last four quarters; a
  year-over-year change compares a quarter with the same quarter a year
  earlier (five points back) and names both periods.
- **Pure.** Inputs are the tools' ``dict[str, Claim]`` outputs; no I/O.
- **Respect the business model.** For banks, free cash flow, capex,
  gross margin and net debt describe the loan book and deposit funding,
  not the business, so those comparisons are skipped (JPM's "−42% FCF
  margin" read as distress in the first eval).

This module has today's comparisons (quality, capital allocation,
valuation, earnings); ``research_derived_history`` has those against the
company's own past and the insider figures, and
``research_derived_inputs`` the helpers both use.
"""
from __future__ import annotations

from typing import Any

from app.schemas.research import Claim
from app.services.research_derived_inputs import (
    QUARTERS_PER_YEAR,
    claims_of,
    derived_claim,
    gap_to_median,
    history_of,
    is_bank_claims,
    number_of,
    ratio_of,
    ttm_of,
    year_apart,
)

# ── Quality ──────────────────────────────────────────────────────────

_MARGIN_LABELS = {
    "gross_margin": "Gross margin",
    "operating_margin": "Operating margin",
    "fcf_margin": "Free cash flow margin",
}
# A bank's gross margin and free cash flow describe its loan book.
_BANK_SKIPPED_MARGINS = frozenset({"gross_margin", "fcf_margin"})
_GROWTH_LABELS = {
    "revenue_per_share": "Revenue per share",
    "operating_income_per_share": "Operating income per share",
}


def quality_claims(fundamentals: Any) -> list[Claim]:
    f = claims_of(fundamentals)
    out: list[Claim] = []

    bank = is_bank_claims(f)
    # Margin change vs the same quarter last year, in points.
    for key, label in _MARGIN_LABELS.items():
        pair = year_apart(f, key)
        if pair and not (bank and key in _BANK_SKIPPED_MARGINS):
            then, now = pair
            out.append(derived_claim(
                f"{label} change, {then.period} → {now.period}",
                now.value - then.value,
                "percentage_points",
                f"{key}[{now.period}] − {key}[{then.period}]",
                f,
            ))

    # Per-share growth vs the same quarter last year (positive base only).
    for key, label in _GROWTH_LABELS.items():
        pair = year_apart(f, key)
        if pair and pair[0].value > 0:
            then, now = pair
            out.append(derived_claim(
                f"{label} growth, {then.period} → {now.period}",
                now.value / then.value - 1,
                "fraction",
                f"{key}[{now.period}] / {key}[{then.period}] − 1",
                f,
            ))

    if bank:
        return out

    fcf_margin_ttm = ratio_of(ttm_of(f, "fcf_per_share"), ttm_of(f, "revenue_per_share"))
    if fcf_margin_ttm is not None:
        out.append(derived_claim(
            "Free cash flow margin (trailing 4 quarters)",
            fcf_margin_ttm,
            "fraction",
            "Σ4Q fcf_per_share / Σ4Q revenue_per_share",
            f,
        ))
        conversion = ratio_of(fcf_margin_ttm, number_of(f, "profit_margin"))
        if conversion is not None:
            out.append(derived_claim(
                "Free cash flow ÷ net income (trailing 12 months)",
                conversion,
                "ratio",
                "TTM FCF margin / info.profitMargins",
                f,
            ))

    debt, cash = number_of(f, "total_debt_per_share"), number_of(f, "cash_and_st_investments_per_share")
    if debt is not None and cash is not None:
        net_debt = debt - cash
        out.append(derived_claim(
            "Net debt per share (debt minus cash; negative = net cash)",
            net_debt,
            "usd_per_share",
            "total_debt_per_share − cash_and_st_investments_per_share (latest quarter)",
            f,
        ))
        if net_debt > 0:
            years = ratio_of(net_debt, ttm_of(f, "ocf_per_share"))
            if years is not None:
                out.append(derived_claim(
                    "Net debt ÷ trailing-12-month operating cash flow (years to repay)",
                    years,
                    "ratio",
                    "net debt per share / Σ4Q ocf_per_share",
                    f,
                ))
    return out


# ── Capital allocation ───────────────────────────────────────────────


def capital_allocation_claims(fundamentals: Any) -> list[Claim]:
    f = claims_of(fundamentals)
    out: list[Claim] = []
    # yfinance's dividendYield is percent-form (2.9 = 2.9%); work in fractions.
    dividend_yield_pct = number_of(f, "dividend_yield")
    dividend_yield = dividend_yield_pct / 100 if dividend_yield_pct else None
    trailing_pe = number_of(f, "trailing_pe")

    if dividend_yield and trailing_pe and trailing_pe > 0:
        out.append(derived_claim(
            "Dividend payout ratio (forward dividend ÷ trailing earnings)",
            dividend_yield * trailing_pe,
            "fraction",
            "info.dividendYield/100 × info.trailingPE",
            f,
        ))

    buyback_yield = number_of(f, "buyback_yield")
    if dividend_yield is not None and buyback_yield is not None:
        out.append(derived_claim(
            "Shareholder yield (forward dividend + latest-year buybacks)",
            dividend_yield + buyback_yield,
            "fraction",
            "info.dividendYield/100 + buyback_yield",
            f,
        ))

    if is_bank_claims(f):
        return out

    fcf_margin_ttm = ratio_of(ttm_of(f, "fcf_per_share"), ttm_of(f, "revenue_per_share"))
    fcf_yield = ratio_of(fcf_margin_ttm, number_of(f, "p_s"))
    if fcf_yield is not None:
        out.append(derived_claim(
            "Free cash flow yield (trailing 12 months)",
            fcf_yield,
            "fraction",
            "TTM FCF margin / price-to-sales (= TTM FCF / market cap)",
            f,
        ))
        if dividend_yield and fcf_yield > 0:
            out.append(derived_claim(
                "Free cash flow ÷ dividends paid (coverage)",
                fcf_yield / dividend_yield,
                "ratio",
                "TTM FCF yield / forward dividend yield",
                f,
            ))

    capex_ttm = ttm_of(f, "capex_per_share")
    capex_intensity = ratio_of(capex_ttm, ttm_of(f, "revenue_per_share"))
    if capex_intensity is not None:
        out.append(derived_claim(
            "Capex as % of revenue (trailing 12 months)",
            capex_intensity,
            "fraction",
            "Σ4Q capex_per_share / Σ4Q revenue_per_share",
            f,
        ))
    capex_of_ocf = ratio_of(capex_ttm, ttm_of(f, "ocf_per_share"))
    if capex_of_ocf is not None:
        out.append(derived_claim(
            "Capex as % of operating cash flow (trailing 12 months)",
            capex_of_ocf,
            "fraction",
            "Σ4Q capex_per_share / Σ4Q ocf_per_share",
            f,
        ))
    pair = year_apart(f, "capex_per_share")
    if pair and pair[0].value > 0:
        then, now = pair
        out.append(derived_claim(
            f"Capex per share growth, {then.period} → {now.period}",
            now.value / then.value - 1,
            "fraction",
            f"capex_per_share[{now.period}] / capex_per_share[{then.period}] − 1",
            f,
        ))
    sbc_of_fcf = ratio_of(ttm_of(f, "sbc_per_share"), ttm_of(f, "fcf_per_share"))
    if sbc_of_fcf is not None:
        out.append(derived_claim(
            "Stock-based compensation as % of free cash flow (trailing 12 months)",
            sbc_of_fcf,
            "fraction",
            "Σ4Q sbc_per_share / Σ4Q fcf_per_share",
            f,
        ))
    return out


# ── Valuation ────────────────────────────────────────────────────────

_PEER_MULTIPLES = {
    "trailing_pe": "Trailing P/E",
    "p_s": "Price-to-sales",
    "ev_ebitda": "EV/EBITDA",
}


def valuation_claims(fundamentals: Any, peers: Any = None) -> list[Claim]:
    f, p = claims_of(fundamentals), claims_of(peers)
    out: list[Claim] = []

    for key, label in _PEER_MULTIPLES.items():
        own, median = number_of(f, key), number_of(p, f"median.{key}")
        if own and own > 0 and median and median > 0:
            gap = own / median - 1
            out.append(derived_claim(
                f"{label} vs peer median of {median:.2f}: {gap_to_median(own, gap, 'peer median')}",
                gap,
                "fraction",
                f"{key} / median.{key} − 1",
                f,
                p,
            ))

    # Peers carry only the gross margin Yahoo reports, so the subject is
    # compared on that figure too, not on the statement-based one in
    # the Quality section.
    own_gm, median_gm = number_of(f, "gross_margin_ttm"), number_of(p, "median.gross_margin")
    if own_gm is not None and median_gm is not None and not is_bank_claims(f):
        out.append(derived_claim(
            f"Gross margin vs peer median of {median_gm * 100:.2f}%",
            own_gm - median_gm,
            "percentage_points",
            "gross_margin_ttm − median.gross_margin (both as Yahoo reports them)",
            f,
            p,
        ))

    trailing, forward = number_of(f, "trailing_pe"), number_of(f, "forward_pe")
    if trailing and forward and trailing > 0 and forward > 0:
        out.append(derived_claim(
            "Earnings growth implied by forward vs trailing P/E",
            trailing / forward - 1,
            "fraction",
            "trailing_pe / forward_pe − 1 (= forward EPS / trailing EPS − 1)",
            f,
        ))
    return out


# ── Earnings ─────────────────────────────────────────────────────────


def earnings_claims(earnings: Any) -> list[Claim]:
    e = claims_of(earnings)
    out: list[Claim] = []
    eps = history_of(e, "eps_actual")

    if len(eps) >= 2 * QUARTERS_PER_YEAR:
        recent = sum(p.value for p in eps[-QUARTERS_PER_YEAR:])
        prior = sum(p.value for p in eps[-2 * QUARTERS_PER_YEAR : -QUARTERS_PER_YEAR])
        if prior > 0:
            out.append(derived_claim(
                "EPS growth, last 4 quarters vs the 4 before",
                recent / prior - 1,
                "fraction",
                "Σ eps_actual[−4:] / Σ eps_actual[−8:−4] − 1",
                e,
            ))

    pair = year_apart(e, "eps_actual")
    if pair and pair[0].value > 0:
        then, now = pair
        out.append(derived_claim(
            f"EPS growth, {then.period} → {now.period}",
            now.value / then.value - 1,
            "fraction",
            f"eps_actual[{now.period}] / eps_actual[{then.period}] − 1",
            e,
        ))

    surprises = history_of(e, "eps_surprise_pct")
    if surprises:
        streak = 0
        for point in reversed(surprises):
            if point.value <= 0:
                break
            streak += 1
        out.append(derived_claim(
            "Consecutive quarters beating consensus (latest backwards)",
            streak,
            "count",
            "count of trailing eps_surprise_pct > 0",
            e,
        ))

    # Latest surprise against the long-run average, so "above/below its
    # usual beat" is a claim rather than the model's comparison (it once
    # called 5.78% "below" a 4.41% average). Surprises are percent-form.
    latest, average = number_of(e, "eps_surprise_pct"), number_of(e, "last_20q.avg_surprise_pct")
    if latest is not None and average is not None:
        out.append(derived_claim(
            "Latest EPS surprise minus the 20-quarter average surprise",
            (latest - average) / 100,
            "percentage_points",
            "eps_surprise_pct − last_20q.avg_surprise_pct",
            e,
        ))
    return out

