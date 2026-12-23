"""
What fetch_fundamentals returns, key by key: the stable list of claim keys
(every one present in a response, None when the provider has nothing), and
each key's description, detail, unit and yfinance info key. The tool
itself is fundamentals.py.
"""
from __future__ import annotations

# ── Stable claim contract ─────────────────────────────────────────────
# Order matters only for deterministic iteration in tests / logs; the
# agent reads by key, not position.
CLAIM_KEYS: tuple[str, ...] = (
    # Valuation
    "trailing_pe",
    "forward_pe",
    "p_s",
    "ev_ebitda",
    "peg",
    # Valuation — the gross margin Yahoo reports, which is what peers
    # are measured on (see ``gross_margin`` in the provider for why the
    # Quality figure is a different number).
    "gross_margin_ttm",
    # Quality (legacy point-in-time)
    "roe",
    "gross_margin",
    "profit_margin",
    # Quality (Phase 3.2.A — per-share growth, history-bearing)
    "revenue_per_share",
    "gross_profit_per_share",
    "operating_income_per_share",
    "fcf_per_share",
    "ocf_per_share",
    # Quality (Phase 3.2.A — margin trends, history-bearing)
    "operating_margin",
    "fcf_margin",
    # Quality (Phase 3.2.C — balance sheet trend, history-bearing)
    "cash_and_st_investments_per_share",
    "total_debt_per_share",
    "total_assets_per_share",
    "total_liabilities_per_share",
    # Capital allocation + sentiment
    "dividend_yield",
    "short_ratio",
    "shares_short",
    "market_cap",
    "buyback_yield",
    "sbc_pct_revenue",
    # Capital allocation (Phase 3.2.B — cash flow components, history-bearing)
    "capex_per_share",
    "sbc_per_share",
    # Quality (Phase 3.2.D — TTM capital efficiency, history-bearing)
    "roic",
    # Trend (legacy single-value YoY delta — kept alongside history)
    "gross_margin_trend_1y",
    # Phase 4.1 — header metadata + 52W band for the dashboard hero card.
    # ``name`` and ``sector_tag`` are also lifted to top-level
    # ``ResearchReport.name`` / ``.sector`` by the orchestrator so the
    # frontend can read them without traversing claims; keeping them as
    # claims here preserves citation discipline.
    "name",
    "sector_tag",
    "fifty_two_week_high",
    "fifty_two_week_low",
)

# Human-readable descriptions for the Claim itself. The agent's prompt
# may quote these verbatim so they should read like analyst column
# headers, not internal ids.
DESCRIPTIONS: dict[str, str] = {
    "trailing_pe": "P/E ratio (trailing 12 months)",
    "forward_pe": "P/E ratio (forward, analyst consensus)",
    "p_s": "Price-to-sales ratio (trailing 12 months)",
    "ev_ebitda": "Enterprise value to EBITDA",
    "peg": "PEG ratio (P/E to growth, trailing)",
    "gross_margin_ttm": "Gross margin, trailing 12 months",
    "roe": "Return on equity",
    "gross_margin": "Gross margin",
    "profit_margin": "Net profit margin",
    "revenue_per_share": "Revenue per share",
    "gross_profit_per_share": "Gross profit per share",
    "operating_income_per_share": "Operating income per share",
    "fcf_per_share": "Free cash flow per share",
    "ocf_per_share": "Operating cash flow per share",
    "operating_margin": "Operating margin",
    "fcf_margin": "Free cash flow margin",
    "cash_and_st_investments_per_share": (
        "Cash + short-term investments per share"
    ),
    "total_debt_per_share": "Total debt per share",
    "total_assets_per_share": "Total assets per share",
    "total_liabilities_per_share": "Total liabilities per share",
    "capex_per_share": "Capital expenditure per share",
    "sbc_per_share": "Stock-based compensation per share",
    "roic": "Return on invested capital (TTM)",
    "dividend_yield": "Forward dividend yield",
    "short_ratio": "Short interest, days-to-cover",
    "shares_short": "Shares sold short",
    "market_cap": "Market capitalization",
    "buyback_yield": "Buyback yield (latest fiscal year)",
    "sbc_pct_revenue": "Stock-based compensation as % of revenue (latest fiscal year)",
    "gross_margin_trend_1y": "Gross margin change, latest fiscal year vs the one before",
    "name": "Company name",
    "sector_tag": "Resolved sector tag",
    "fifty_two_week_high": "52-week high",
    "fifty_two_week_low": "52-week low",
}

# Per-claim Source.detail. Format is intentionally human-readable —
# this string is rendered into the report as part of the citation, so
# "info.trailingPE" beats "tpe" and "computed: ..." beats a code path.
DETAILS: dict[str, str] = {
    "trailing_pe": "info.trailingPE",
    "forward_pe": "info.forwardPE",
    "p_s": "info.priceToSalesTrailing12Months",
    "ev_ebitda": "info.enterpriseToEbitda",
    "peg": "info.trailingPegRatio",
    "gross_margin_ttm": "info.grossMargins (the figure peers are compared on)",
    "roe": "info.returnOnEquity",
    "gross_margin": (
        "computed: quarterly_financials.GrossProfit / TotalRevenue, latest "
        "quarter (info.grossMargins when there are no quarterly statements)"
    ),
    "profit_margin": "info.profitMargins",
    "revenue_per_share": (
        "computed: quarterly_financials.TotalRevenue / DilutedAverageShares"
    ),
    "gross_profit_per_share": (
        "computed: quarterly_financials.GrossProfit / DilutedAverageShares"
    ),
    "operating_income_per_share": (
        "computed: quarterly_financials.OperatingIncome / DilutedAverageShares"
    ),
    "fcf_per_share": (
        "computed: quarterly_cashflow.FreeCashFlow / DilutedAverageShares"
    ),
    "ocf_per_share": (
        "computed: quarterly_cashflow.OperatingCashFlow / DilutedAverageShares"
    ),
    "operating_margin": (
        "computed: quarterly_financials.OperatingIncome / TotalRevenue"
    ),
    "fcf_margin": (
        "computed: quarterly_cashflow.FreeCashFlow / quarterly_financials.TotalRevenue"
    ),
    "cash_and_st_investments_per_share": (
        "computed: quarterly_balance_sheet.CashCashEquivalentsAndShortTermInvestments"
        " / DilutedAverageShares"
    ),
    "total_debt_per_share": (
        "computed: quarterly_balance_sheet.TotalDebt / DilutedAverageShares"
    ),
    "total_assets_per_share": (
        "computed: quarterly_balance_sheet.TotalAssets / DilutedAverageShares"
    ),
    "total_liabilities_per_share": (
        "computed: quarterly_balance_sheet.TotalLiabilitiesNetMinorityInterest"
        " / DilutedAverageShares"
    ),
    "capex_per_share": (
        "computed: |quarterly_cashflow.CapitalExpenditure| / DilutedAverageShares"
    ),
    "sbc_per_share": (
        "computed: quarterly_cashflow.StockBasedCompensation / DilutedAverageShares"
    ),
    "roic": (
        "computed: TTM(OperatingIncome*(1-0.21)) / quarterly_balance_sheet.InvestedCapital"
        " — flat 21% US corporate tax rate"
    ),
    "dividend_yield": "info.dividendYield",
    "short_ratio": "info.shortRatio",
    "shares_short": "info.sharesShort",
    "market_cap": "info.marketCap",
    "buyback_yield": "computed: |cashflow.RepurchaseOfCapitalStock| / info.marketCap",
    "sbc_pct_revenue": "computed: cashflow.StockBasedCompensation / financials.TotalRevenue",
    "gross_margin_trend_1y": (
        "computed: financials.GrossProfit/TotalRevenue, year-over-year delta"
    ),
    # Phase 4.1 — hero card metadata.
    "name": "info.longName",
    "sector_tag": "computed: app.services.sectors.resolve_sector(symbol, info.industry)",
    "fifty_two_week_high": "info.fiftyTwoWeekHigh",
    "fifty_two_week_low": "info.fiftyTwoWeekLow",
}

# Phase 4.3.X — display-unit hint for the frontend formatter. See
# ``app.schemas.research.ClaimUnit`` for the literal categories.
#
# Why each choice:
# - Ratios (P/E, EV/EBITDA, PEG, short days-to-cover) — show verbatim.
# - Fractions (margins, ROE, ROIC, buyback yield, SBC % revenue,
#   gross-margin trend) — yfinance returns these as 0.x decimals, so
#   the formatter ×100s them. ROE-class values > 1 (Apple = 1.41) keep
#   the % suffix instead of being silently rendered as "1.41".
# - Percent-form (dividend_yield) — yfinance returns this in already-
#   percent form (0.39 means "0.39%"); the formatter must NOT ×100.
# - Per-share dollars — small magnitudes (< $1 for capital-light
#   companies) had been rendering as percents under the legacy
#   heuristic. Now they're explicit "$0.16" / "$3.48".
# - Plain USD (market cap, 52W band) — abbreviated as "$4.11T" with
#   a $ prefix.
# - Counts (shares short) — abbreviated, no $.
# - Strings (name, sector tag) — pass through.
UNITS: dict[str, str] = {
    "trailing_pe": "ratio",
    "forward_pe": "ratio",
    "p_s": "ratio",
    "ev_ebitda": "ratio",
    "peg": "ratio",
    "gross_margin_ttm": "fraction",
    "roe": "fraction",
    "gross_margin": "fraction",
    "profit_margin": "fraction",
    "revenue_per_share": "usd_per_share",
    "gross_profit_per_share": "usd_per_share",
    "operating_income_per_share": "usd_per_share",
    "fcf_per_share": "usd_per_share",
    "ocf_per_share": "usd_per_share",
    "operating_margin": "fraction",
    "fcf_margin": "fraction",
    "cash_and_st_investments_per_share": "usd_per_share",
    "total_debt_per_share": "usd_per_share",
    "total_assets_per_share": "usd_per_share",
    "total_liabilities_per_share": "usd_per_share",
    "capex_per_share": "usd_per_share",
    "sbc_per_share": "usd_per_share",
    "roic": "fraction",
    "dividend_yield": "percent",
    "short_ratio": "ratio",
    "shares_short": "shares",
    "market_cap": "usd",
    "buyback_yield": "fraction",
    "sbc_pct_revenue": "fraction",
    "gross_margin_trend_1y": "percentage_points",
    "name": "string",
    "sector_tag": "string",
    "fifty_two_week_high": "usd",
    "fifty_two_week_low": "usd",
}
# Sanity-check: keep `UNITS` in sync with `DESCRIPTIONS` / `CLAIM_KEYS`.
# The orchestrator iterates `CLAIM_KEYS` so a forgotten unit annotation
# would silently fall through to the legacy heuristic. Asserting at
# import time means the test suite catches drift loudly.
assert set(UNITS.keys()) == set(CLAIM_KEYS), (
    f"UNITS out of sync with CLAIM_KEYS: "
    f"missing={set(CLAIM_KEYS) - set(UNITS.keys())}, "
    f"extra={set(UNITS.keys()) - set(CLAIM_KEYS)}"
)

# yfinance .info key for each info-derived claim. The remaining three
# claims are computed from financials/cashflow DataFrames below.
INFO_KEYS: dict[str, str] = {
    "trailing_pe": "trailingPE",
    "forward_pe": "forwardPE",
    "p_s": "priceToSalesTrailing12Months",
    "ev_ebitda": "enterpriseToEbitda",
    "peg": "trailingPegRatio",
    "gross_margin_ttm": "grossMargins",
    "roe": "returnOnEquity",
    "gross_margin": "grossMargins",
    "profit_margin": "profitMargins",
    "dividend_yield": "dividendYield",
    "short_ratio": "shortRatio",
    "shares_short": "sharesShort",
    "market_cap": "marketCap",
    # Phase 4.1.
    "name": "longName",
    "fifty_two_week_high": "fiftyTwoWeekHigh",
    "fifty_two_week_low": "fiftyTwoWeekLow",
}
