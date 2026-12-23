"""
Tests for ``app.services.research_tool_registry``.

The registry is a pure-data declaration of:
  1. Which sections appear in each focus mode.
  2. Which tools each section needs.
  3. How to extract that section's Claims from a tool-output dict.

No I/O, no LLM, no async — every test is a fast unit check.
"""
from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.schemas.research import Claim, ClaimHistoryPoint, Source
from app.schemas.ten_k import Extracted10KSection, Risk10KDiff, RiskCategory
from app.services.research_derived_inputs import DERIVED_TOOL
from app.services.research_tool_registry import (
    SECTIONS_BY_FOCUS,
    Focus,
    tools_for,
)

# ── Claim-builder helpers ─────────────────────────────────────────────


def _claim(description: str, value: object) -> Claim:
    return Claim(
        description=description,
        value=value,  # type: ignore[arg-type]
        source=Source(tool="test.tool", fetched_at=datetime.now(UTC)),
    )


def _make_fundamentals_output() -> dict[str, Claim]:
    """All fundamentals keys (Phase 3.2.D: 29 total — 28 from 3.2.B+C
    plus the new ROIC claim), every value populated."""
    return {
        # Valuation
        "trailing_pe": _claim("Trailing P/E", 28.5),
        "forward_pe": _claim("Forward P/E", 25.0),
        "p_s": _claim("P/S", 7.2),
        "ev_ebitda": _claim("EV/EBITDA", 21.0),
        "peg": _claim("PEG", 2.1),
        "gross_margin_ttm": _claim("Gross margin, trailing 12 months", 0.45),
        # Quality (legacy)
        "roe": _claim("ROE", 0.45),
        "gross_margin": _claim("Gross margin", 0.46),
        "profit_margin": _claim("Profit margin", 0.25),
        "gross_margin_trend_1y": _claim("Gross-margin YoY trend", 0.005),
        # Quality (Phase 3.2.A — per-share growth + margin trends)
        "revenue_per_share": _claim("Revenue per share", 0.10),
        "gross_profit_per_share": _claim("Gross profit per share", 0.07),
        "operating_income_per_share": _claim("Operating income per share", 0.03),
        "fcf_per_share": _claim("Free cash flow per share", 0.02),
        "ocf_per_share": _claim("Operating cash flow per share", 0.025),
        "operating_margin": _claim("Operating margin", 0.30),
        "fcf_margin": _claim("Free cash flow margin", 0.20),
        # Quality (Phase 3.2.C — balance sheet trend)
        "cash_and_st_investments_per_share": _claim(
            "Cash + short-term investments per share", 0.80
        ),
        "total_debt_per_share": _claim("Total debt per share", 0.20),
        "total_assets_per_share": _claim("Total assets per share", 3.00),
        "total_liabilities_per_share": _claim("Total liabilities per share", 1.20),
        # Capital allocation
        "dividend_yield": _claim("Dividend yield", 0.005),
        "short_ratio": _claim("Short ratio", 1.2),
        "shares_short": _claim("Shares short", 100_000_000),
        "market_cap": _claim("Market cap", 3_500_000_000_000),
        "buyback_yield": _claim("Buyback yield", 0.04),
        "sbc_pct_revenue": _claim("SBC % revenue", 0.07),
        # Capital allocation (Phase 3.2.B — cash flow components)
        "capex_per_share": _claim("Capital expenditure per share", 0.005),
        "sbc_per_share": _claim("Stock-based compensation per share", 0.004),
        # Quality (Phase 3.2.D — ROIC TTM)
        "roic": _claim("Return on invested capital (TTM)", 0.92),
    }


# ── Focus enum + section catalog ──────────────────────────────────────


def test_focus_full_section_catalog() -> None:
    """Catalog (Phase 4.4.A): Business + News (ContextBand) followed
    by the 7 numeric sections."""
    titles = [s.title for s in SECTIONS_BY_FOCUS[Focus.FULL]]
    assert titles == [
        "Business",
        "News",
        "Valuation",
        "Quality",
        "Capital Allocation",
        "Earnings",
        "Peers",
        "Risk Factors",
        "Insider Activity",
        "Macro",
    ]


def test_focus_earnings_section_catalog() -> None:
    """Catalog (Phase 4.4.A): News (event-relevant) + Earnings +
    Valuation + Risk Factors. Business omitted — full-research-only
    context."""
    titles = [s.title for s in SECTIONS_BY_FOCUS[Focus.EARNINGS]]
    assert titles == ["News", "Earnings", "Valuation", "Risk Factors"]


def test_every_focus_section_declares_at_least_one_tool() -> None:
    """A section without an upstream tool is dead code; guard against."""
    for focus, sections in SECTIONS_BY_FOCUS.items():
        for spec in sections:
            assert spec.tools_required, (
                f"{focus.value}/{spec.title} declares no required tools"
            )


# ── tools_for: which tools to invoke per focus ────────────────────────


def test_tools_for_full_lists_every_required_tool() -> None:
    """Full mode invokes the union of tools across all 9 sections
    (Phase 4.4.A added Business + News)."""
    assert tools_for(Focus.FULL) == {
        "fetch_fundamentals",
        "fetch_earnings",
        "fetch_peers",
        "fetch_macro",
        "extract_10k_risks_diff",
        "extract_10k_business",
        "fetch_business_info",
        "fetch_news",
        "fetch_annual_history",
        "fetch_insider_activity",
    }


def test_tools_for_earnings_drops_peers_macro_and_quality_only_tools() -> None:
    """Earnings focus is narrower; peers + macro are not invoked."""
    tools = tools_for(Focus.EARNINGS)
    assert "fetch_peers" not in tools
    assert "fetch_macro" not in tools
    # Still needs fundamentals (Valuation) + earnings + 10-K
    assert tools >= {
        "fetch_fundamentals",
        "fetch_earnings",
        "extract_10k_risks_diff",
        "extract_10k_business",
    }


def test_tools_for_returns_a_set_not_a_list() -> None:
    """Deduplication matters: fundamentals feeds 3 sections in full mode
    but the orchestrator should only invoke it once."""
    tools = tools_for(Focus.FULL)
    assert isinstance(tools, set)
    # Spot-check: fundamentals appears once in the output even though
    # Valuation, Quality, and Capital Allocation each require it.
    assert sum(1 for t in tools if t == "fetch_fundamentals") == 1


# ── Section builders: tool outputs → Claims ───────────────────────────


def _spec(focus: Focus, title: str):
    return next(s for s in SECTIONS_BY_FOCUS[focus] if s.title == title)


def _tool_claims(claims: list[Claim]) -> list[Claim]:
    """The claims that came from the tool, without ADR 0007's derived ones."""
    return [c for c in claims if c.source.tool != DERIVED_TOOL]


def test_valuation_builder_takes_only_valuation_keys() -> None:
    fundamentals = _make_fundamentals_output()
    outputs = {"fetch_fundamentals": fundamentals}

    claims = _tool_claims(_spec(Focus.FULL, "Valuation").builder(outputs))
    descriptions = {c.description for c in claims}

    # 5 valuation metrics, plus the trailing gross margin the peer
    # comparison is made on (2026-11, dogfood #20).
    assert len(claims) == 6
    assert {"Trailing P/E", "Forward P/E", "P/S", "EV/EBITDA", "PEG"} <= descriptions
    assert "Gross margin, trailing 12 months" in descriptions
    # Quality / capital-alloc keys are NOT in the Valuation section.
    assert "ROE" not in descriptions
    assert "Dividend yield" not in descriptions


def test_quality_builder_takes_only_quality_keys() -> None:
    """Phase 3.2.D: Quality section grows to 16 claims with the new
    ROIC TTM. 15 from 3.2.B+C (legacy + per-share growth + margin
    trends + balance-sheet trend) plus 1 ROIC. The visual layer
    renders sparklines next to history-bearing rows; the section's
    prose stays bounded at 2-4 sentences regardless of metric count."""
    fundamentals = _make_fundamentals_output()
    outputs = {"fetch_fundamentals": fundamentals}

    claims = _tool_claims(_spec(Focus.FULL, "Quality").builder(outputs))
    descriptions = {c.description for c in claims}

    expected_quality = {
        # Legacy
        "ROE",
        "Gross margin",
        "Profit margin",
        "Gross-margin YoY trend",
        # Phase 3.2.A — per-share growth
        "Revenue per share",
        "Gross profit per share",
        "Operating income per share",
        "Free cash flow per share",
        "Operating cash flow per share",
        # Phase 3.2.A — margin trends
        "Operating margin",
        "Free cash flow margin",
        # Phase 3.2.C — balance sheet trend
        "Cash + short-term investments per share",
        "Total debt per share",
        "Total assets per share",
        "Total liabilities per share",
        # Phase 3.2.D — ROIC TTM
        "Return on invested capital (TTM)",
    }
    assert expected_quality <= descriptions
    assert len(claims) == 16, "Quality section should have 16 claims"
    assert "Trailing P/E" not in descriptions
    assert "Market cap" not in descriptions
    # Capital-allocation cash-flow components don't bleed in.
    assert "Capital expenditure per share" not in descriptions
    assert "Stock-based compensation per share" not in descriptions


def test_capital_allocation_builder_takes_only_cap_alloc_keys() -> None:
    """Phase 3.2.B: Capital Allocation grows from 6 to 8 claims with
    cash flow components (CapEx/share, SBC/share) joining the existing
    yield + market-cap mix."""
    fundamentals = _make_fundamentals_output()
    outputs = {"fetch_fundamentals": fundamentals}

    claims = _tool_claims(_spec(Focus.FULL, "Capital Allocation").builder(outputs))
    descriptions = {c.description for c in claims}

    expected = {
        # Legacy
        "Dividend yield",
        "Buyback yield",
        "SBC % revenue",
        "Short ratio",
        "Shares short",
        "Market cap",
        # Phase 3.2.B — cash flow components
        "Capital expenditure per share",
        "Stock-based compensation per share",
    }
    assert expected <= descriptions
    assert len(claims) == 8, "Capital Allocation section should have 8 claims"
    # Quality and BS-trend metrics don't bleed in.
    assert "Revenue per share" not in descriptions
    assert "Total debt per share" not in descriptions
    assert "Trailing P/E" not in descriptions


def _annual_output() -> dict[str, Claim]:
    """fetch_annual_history: six years of revenue / EPS / FCF per share,
    operating income empty (fewer than two points upstream)."""
    from app.services import annual_history

    years = range(2020, 2026)
    series = {
        "revenue_per_share_annual": [ClaimHistoryPoint(period=str(y), value=10.0 + y - 2020) for y in years],
        "eps_diluted_annual": [ClaimHistoryPoint(period=str(y), value=1.0 + (y - 2020) / 10) for y in years],
        "fcf_per_share_annual": [ClaimHistoryPoint(period=str(y), value=2.0) for y in years],
    }
    return annual_history.build_claims(series)


def test_quality_carries_the_annual_sec_series_that_have_history() -> None:
    """2026-11 — the 10-year per-share view reads these from Quality."""
    spec = _spec(Focus.FULL, "Quality")
    assert "fetch_annual_history" in spec.tools_required
    outputs = {"fetch_fundamentals": _make_fundamentals_output(), "fetch_annual_history": _annual_output()}
    claims = spec.builder(outputs)
    descriptions = [c.description for c in claims]
    assert "Revenue per share, annual (SEC filings)" in descriptions
    assert "Diluted EPS, annual (SEC filings)" in descriptions
    assert "Free cash flow per share, annual (SEC filings)" in descriptions
    # No history upstream → no claim (it would be an empty row).
    assert "Operating income per share, annual (SEC filings)" not in descriptions
    assert "Revenue per share, compound annual growth, 2020 → 2025" in descriptions
    # Derived claims still come last.
    tool = _tool_claims(claims)
    assert all(c.source.tool == DERIVED_TOOL for c in claims[len(tool):])


def test_quality_drops_annual_free_cash_flow_for_banks() -> None:
    fundamentals = _make_fundamentals_output()
    fundamentals["sector_tag"] = _claim("Sector tag", "banks")
    outputs = {"fetch_fundamentals": fundamentals, "fetch_annual_history": _annual_output()}
    descriptions = [c.description for c in _spec(Focus.FULL, "Quality").builder(outputs)]
    assert "Revenue per share, annual (SEC filings)" in descriptions
    assert not any(d.startswith("Free cash flow per share, annual") for d in descriptions)
    assert not any(d.startswith("Free cash flow per share, compound") for d in descriptions)


# ── ADR 0007 — derived comparison claims ─────────────────────────────


def test_numeric_sections_end_with_derived_comparisons() -> None:
    outputs = {"fetch_fundamentals": _make_fundamentals_output()}
    for title in ("Valuation", "Quality", "Capital Allocation"):
        claims = _spec(Focus.FULL, title).builder(outputs)
        tool = _tool_claims(claims)
        derived = claims[len(tool):]
        assert derived, f"{title} should carry derived claims"
        assert all(c.source.tool == DERIVED_TOOL for c in derived), "derived claims come last"


def test_full_valuation_reads_peers_for_premium_claims() -> None:
    spec = _spec(Focus.FULL, "Valuation")
    assert "fetch_peers" in spec.tools_required
    outputs = {
        "fetch_fundamentals": _make_fundamentals_output(),
        "fetch_peers": {"median.trailing_pe": _claim("Median P/E", 30.0)},
    }
    descriptions = [c.description for c in spec.builder(outputs)]
    assert any(d.startswith("Trailing P/E vs peer median of 30.00: today ") for d in descriptions)


def test_earnings_focus_valuation_does_not_add_a_peers_fetch() -> None:
    """The earnings lens stays lean: no extra yfinance fan-out for peers."""
    assert "fetch_peers" not in _spec(Focus.EARNINGS, "Valuation").tools_required


def test_section_builders_return_empty_when_tool_output_missing() -> None:
    """A section must not raise when its required tool failed upstream.

    The orchestrator passes ``{}`` for a tool that errored out; the
    builder returns ``[]`` and confidence-stamping renders the section
    as LOW with an empty claims list.
    """
    for spec in SECTIONS_BY_FOCUS[Focus.FULL]:
        assert spec.builder({}) == []


def test_earnings_builder_returns_all_earnings_claims() -> None:
    """Earnings section takes every claim the tool emitted, not a subset."""
    earnings = {
        f"q{i}.eps_actual": _claim(f"Q{i} EPS actual", 1.0 + i * 0.1) for i in range(1, 5)
    }
    outputs = {"fetch_earnings": earnings}

    claims = _spec(Focus.FULL, "Earnings").builder(outputs)
    assert len(claims) == 4


def test_peers_builder_returns_all_peer_claims() -> None:
    peers = {
        "sector": _claim("Sector", "megacap_tech"),
        "peers_list": _claim("Peers", "MSFT, GOOGL"),
        "MSFT.trailing_pe": _claim("MSFT P/E", 26.6),
    }
    outputs = {"fetch_peers": peers}

    claims = _spec(Focus.FULL, "Peers").builder(outputs)
    assert len(claims) == 3


def test_macro_builder_returns_all_macro_claims() -> None:
    macro = {
        "sector": _claim("Sector", "megacap_tech"),
        "DGS10.value": _claim("10Y Treasury yield", 4.32),
    }
    outputs = {"fetch_macro": macro}

    claims = _spec(Focus.FULL, "Macro").builder(outputs)
    assert len(claims) == 2


# ── Risk Factors: special non-dict[str, Claim] adapter ────────────────


def _mk_extracted_section(*, accession: str, char_count: int) -> Extracted10KSection:
    return Extracted10KSection(
        symbol="AAPL",
        accession=accession,
        filed_at=datetime(2024, 11, 1, tzinfo=UTC),
        section_id="Item 1A",
        section_title="Risk Factors",
        text="x" * char_count,
        char_count=char_count,
        primary_doc_url="https://www.sec.gov/foo.htm",
    )


def _mk_risks_diff() -> Risk10KDiff:
    return Risk10KDiff(
        symbol="AAPL",
        current=_mk_extracted_section(
            accession="0000320193-25-000079", char_count=68_000
        ),
        prior=_mk_extracted_section(
            accession="0000320193-24-000123", char_count=68_700
        ),
        added_paragraphs=["new risk 1", "new risk 2"],
        removed_paragraphs=["old risk"],
        kept_paragraph_count=83,
        char_delta=-700,
    )


def test_risk_factors_builder_converts_diff_to_claims() -> None:
    """Risk10KDiff → list[Claim] with counts + char delta."""
    diff = _mk_risks_diff()
    outputs = {"extract_10k_risks_diff": diff, "extract_10k_business": None}

    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    descriptions = {c.description: c.value for c in claims}

    assert descriptions.get("Newly added risk paragraphs vs prior 10-K") == 2
    assert descriptions.get("Risk paragraphs dropped vs prior 10-K") == 1
    assert descriptions.get("Risk paragraphs kept (carryover)") == 83
    assert descriptions.get("Item 1A char delta vs prior 10-K") == -700


def test_risk_factors_builder_includes_business_section_when_present() -> None:
    """Business section adds its own claim (length, accession)."""
    diff = _mk_risks_diff()
    business = _mk_extracted_section(
        accession="0000320193-25-000079", char_count=16_000
    )
    outputs = {
        "extract_10k_risks_diff": diff,
        "extract_10k_business": business,
    }

    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    descriptions = {c.description: c.value for c in claims}

    assert descriptions.get("Business section length (chars)") == 16_000


def test_risk_factors_builder_handles_none_diff() -> None:
    """When the diff tool failed (None), section degrades gracefully."""
    outputs = {"extract_10k_risks_diff": None, "extract_10k_business": None}
    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    assert claims == []


def test_risk_factors_builder_returns_business_only_when_diff_unavailable() -> None:
    """Diff is None but business section was extracted: still emit business claim."""
    business = _mk_extracted_section(
        accession="0000320193-25-000079", char_count=16_000
    )
    outputs = {
        "extract_10k_risks_diff": None,
        "extract_10k_business": business,
    }

    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    descriptions = {c.description for c in claims}
    assert "Business section length (chars)" in descriptions


# ── Phase 4.3.B: per-category risk paragraph delta claims ────────────


def test_risk_factors_builder_emits_per_category_delta_claims() -> None:
    """When ``Risk10KDiff.category_deltas`` carries non-zero buckets,
    ``_build_risk_factors`` emits one Claim per category in addition to
    the 4 aggregate claims. Description is stable so the frontend
    extractor can match on it."""
    diff = Risk10KDiff(
        symbol="AAPL",
        current=_mk_extracted_section(
            accession="0000320193-25-000079", char_count=68_000
        ),
        prior=_mk_extracted_section(
            accession="0000320193-24-000123", char_count=68_700
        ),
        added_paragraphs=["new risk 1", "new risk 2", "new risk 3"],
        removed_paragraphs=["old risk"],
        kept_paragraph_count=83,
        char_delta=-700,
        category_deltas={
            RiskCategory.AI_REGULATORY: 2,
            RiskCategory.SUPPLY_CONCENTRATION: -1,
            RiskCategory.CYBERSECURITY: 1,
        },
    )
    outputs = {"extract_10k_risks_diff": diff, "extract_10k_business": None}

    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    by_desc = {c.description: c.value for c in claims}

    # Aggregates still present.
    assert by_desc["Newly added risk paragraphs vs prior 10-K"] == 3
    assert by_desc["Risk paragraphs dropped vs prior 10-K"] == 1

    # New per-category claims with stable description shape.
    assert by_desc["AI / regulatory risk paragraph delta vs prior 10-K"] == 2
    assert (
        by_desc["Supply concentration risk paragraph delta vs prior 10-K"]
        == -1
    )
    assert by_desc["Cybersecurity risk paragraph delta vs prior 10-K"] == 1

    # Categories with delta == 0 (or not present in the dict) are NOT
    # emitted as claims — keeps the Risk Factors section concise.
    assert "Macro risk paragraph delta vs prior 10-K" not in by_desc
    assert "Other risk paragraph delta vs prior 10-K" not in by_desc


def test_risk_factors_builder_omits_per_category_when_deltas_empty() -> None:
    """Pre-4.3.B cached rows + stable disclosures both end up here:
    no per-category claims emitted, just the 4 aggregates."""
    diff = _mk_risks_diff()  # category_deltas defaults to {}
    outputs = {"extract_10k_risks_diff": diff, "extract_10k_business": None}

    claims = _spec(Focus.FULL, "Risk Factors").builder(outputs)
    descriptions = {c.description for c in claims}

    # No claim description should contain the per-category suffix.
    assert all(
        "paragraph delta vs prior 10-K" not in d
        or d == "Item 1A char delta vs prior 10-K"  # different shape
        for d in descriptions
    )
    # Sanity: still emits the 4 aggregates.
    assert "Newly added risk paragraphs vs prior 10-K" in descriptions
    assert "Item 1A char delta vs prior 10-K" in descriptions


# ── Phase 4.4.A: Business + News sections ────────────────────────────


def test_focus_full_includes_business_and_news_sections() -> None:
    """4.4.A adds Business + News to the FULL focus catalog. Order
    matters — these belong at the front so SymbolDetailPage's
    ContextBand renders them above the row-2 grid."""
    titles = [s.title for s in SECTIONS_BY_FOCUS[Focus.FULL]]
    assert "Business" in titles
    assert "News" in titles
    # Business + News come before the existing numeric sections.
    assert titles.index("Business") < titles.index("Valuation")
    assert titles.index("News") < titles.index("Valuation")


def test_focus_earnings_includes_news_but_not_business() -> None:
    """Earnings focus stays narrow. News is event-relevant; Business is
    full-research-only context that doesn't fit the earnings lens."""
    titles = [s.title for s in SECTIONS_BY_FOCUS[Focus.EARNINGS]]
    assert "News" in titles
    assert "Business" not in titles


def test_business_builder_passes_through_dict_claims() -> None:
    """``fetch_business_info`` returns ``dict[str, Claim]``; the
    builder hands them through unchanged (same pattern as fetch_peers
    / fetch_macro)."""
    business_claims = {
        "summary": _claim("Business description (from 10-K filing)", "Apple…"),
        "hq": _claim("Headquarters location", "Cupertino, CA, United States"),
        "employee_count": _claim("Full-time employee count", 164_000),
    }
    outputs = {"fetch_business_info": business_claims}

    claims = _spec(Focus.FULL, "Business").builder(outputs)
    assert len(claims) == 3
    descriptions = {c.description for c in claims}
    assert "Business description (from 10-K filing)" in descriptions
    assert "Headquarters location" in descriptions
    assert "Full-time employee count" in descriptions


def test_news_builder_passes_through_dict_claims() -> None:
    """``fetch_news`` returns ``dict[str, Claim]`` with one Claim per
    article; the builder forwards them all so the eval rubric sees
    each headline as a citable Claim."""
    news_claims = {
        f"news_{i}": _claim(f"Headline {i}", "positive")
        for i in range(3)
    }
    outputs = {"fetch_news": news_claims}

    claims = _spec(Focus.FULL, "News").builder(outputs)
    assert len(claims) == 3


def test_valuation_carries_the_gross_margin_peers_are_measured_on() -> None:
    """Dogfood 2026-11 #20: the peer comparison cites Yahoo's trailing
    gross margin, so that figure sits in the section that compares."""
    outputs = {"fetch_fundamentals": _make_fundamentals_output()}

    claims = _spec(Focus.FULL, "Valuation").builder(outputs)

    assert "Gross margin, trailing 12 months" in {c.description for c in claims}


def test_a_banks_valuation_leaves_gross_margin_out() -> None:
    fundamentals = {**_make_fundamentals_output(), "sector_tag": _claim("Resolved sector tag", "banks")}

    claims = _spec(Focus.FULL, "Valuation").builder({"fetch_fundamentals": fundamentals})

    assert not any("gross margin" in c.description.lower() for c in claims)


# ── Valuation against the company's own history (2026-11) ────────────


def _annual_with_multiples() -> dict[str, Claim]:
    from app.schemas.research import ClaimHistoryPoint

    def series(description: str, values: list[float]) -> Claim:
        claim = _claim(description, values[-1])
        return claim.model_copy(
            update={"history": [ClaimHistoryPoint(period=str(2021 + i), value=v) for i, v in enumerate(values)]}
        )

    return {
        "revenue_per_share_annual": series("Revenue per share, annual (SEC filings)", [1.0, 2.0, 3.0, 4.0, 5.0]),
        "eps_diluted_annual": series("Diluted EPS, annual (SEC filings)", [0.1, 0.2, 0.3, 0.4, 0.5]),
        "fcf_per_share_annual": series("Free cash flow per share, annual (SEC filings)", [0.1, 0.2, 0.2, 0.3, 0.4]),
        "pe_annual": series("P/E at fiscal year-end (SEC filings)", [10.0, 12.0, 14.0, 16.0, 18.0]),
        "ps_annual": series("Price-to-sales at fiscal year-end (SEC filings)", [4.0, 5.0, 6.0, 7.0, 8.0]),
        "pfcf_annual": series("Price-to-free-cash-flow at fiscal year-end (SEC filings)", [20.0, 22.0, 25.0, 30.0, 26.0]),
    }


def test_valuation_carries_the_year_end_multiples_and_their_comparisons() -> None:
    outputs = {"fetch_fundamentals": _make_fundamentals_output(), "fetch_annual_history": _annual_with_multiples()}

    descriptions = [c.description for c in _spec(Focus.FULL, "Valuation").builder(outputs)]

    assert "P/E at fiscal year-end (SEC filings)" in descriptions
    assert "Price-to-sales at fiscal year-end (SEC filings)" in descriptions
    assert any(d.startswith("Median P/E across 5 fiscal year-ends (2021–2025)") for d in descriptions)
    assert any(d.startswith("Trailing P/E vs its own median of 14.00") for d in descriptions)
    assert "fetch_annual_history" in _spec(Focus.FULL, "Valuation").tools_required


def test_quality_keeps_the_per_share_series_and_not_the_multiples() -> None:
    outputs = {"fetch_fundamentals": _make_fundamentals_output(), "fetch_annual_history": _annual_with_multiples()}

    descriptions = {c.description for c in _spec(Focus.FULL, "Quality").builder(outputs)}

    assert "Revenue per share, annual (SEC filings)" in descriptions
    assert not any("fiscal year-end" in d for d in descriptions)


def test_a_multiple_with_no_history_stays_out_of_valuation() -> None:
    annual = _annual_with_multiples()
    annual["pfcf_annual"] = _claim("Price-to-free-cash-flow at fiscal year-end (SEC filings)", None)
    outputs = {"fetch_fundamentals": _make_fundamentals_output(), "fetch_annual_history": annual}

    descriptions = {c.description for c in _spec(Focus.FULL, "Valuation").builder(outputs)}

    assert "Price-to-free-cash-flow at fiscal year-end (SEC filings)" not in descriptions


# ── Insider activity (2026-11) ───────────────────────────────────────


def _insider_output(sell: float | None = 1_378_000_000.0) -> dict[str, Claim]:
    from app.services import form_4

    claims = {key: _claim(form_4.DESCRIPTIONS[key], None) for key in form_4.CLAIM_KEYS}
    claims["sell_dollars"] = _claim(form_4.DESCRIPTIONS["sell_dollars"], sell)
    claims["buy_dollars"] = _claim(form_4.DESCRIPTIONS["buy_dollars"], 0.0)
    claims["person.1"] = _claim("STEVENS MARK A (Director): net bought (+) or sold (−), last 6 months", -1_353_000_000.0)
    return claims


def test_the_insider_section_carries_the_tool_claims_people_and_comparison() -> None:
    spec = _spec(Focus.FULL, "Insider Activity")
    assert set(spec.tools_required) == {"fetch_insider_activity", "fetch_fundamentals"}

    fundamentals = {"market_cap": _claim("Market capitalization", 4_400_000_000_000.0)}
    claims = spec.builder({"fetch_insider_activity": _insider_output(), "fetch_fundamentals": fundamentals})
    descriptions = [c.description for c in claims]

    assert "Sales by officers and directors, last 6 months" in descriptions
    assert "STEVENS MARK A (Director): net bought (+) or sold (−), last 6 months" in descriptions
    share = next(c for c in claims if c.description.startswith("Officer and director sales as a share of market cap"))
    assert share.value == pytest.approx(1_378_000_000 / 4_400_000_000_000)
    assert share.source.tool == DERIVED_TOOL
