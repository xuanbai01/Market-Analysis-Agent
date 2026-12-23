"""
10-K Item 1 (Business) and Item 1A (Risk Factors) extractors.

Real 10-K HTML is messy: XBRL inline tags everywhere, layouts that vary
by filer, and a Table of Contents at the start that mentions every Item
header. The strategy here is "best-effort regex extraction over
lxml-flattened text, with graceful None on miss":

1. ``lxml.html`` flattens HTML to plain text and to paragraphs in one
   parse (libxml2's HTML parser is forgiving of malformed markup;
   ``<ix:nonNumeric>`` and other XBRL tags give up their text).
2. Regex anchors find candidate ``(start, end)`` pairs for the section
   we want.
3. The "longest match" heuristic picks the real section over the TOC —
   the TOC lists every Item with ~30-100 chars between markers, while
   the real section runs 10-150 KB.
4. Below the 500-char sanity threshold → return ``None``. Defends
   against rare layouts where only the TOC matches.

When the regex layer doesn't find the section, we return ``None`` and
the agent surfaces "10-K extraction unavailable for this filer". An
LLM-based fallback ("here's the 10-K, extract Item 1A") is a deliberate
follow-up — first we want to measure regex hit-rate on real filings.

## Three entry points, one extraction layer

- ``extract_10k_business(symbol)`` — fetches the latest 10-K, returns
  Item 1 as ``Extracted10KSection``.
- ``extract_10k_risks(symbol, prior=False)`` — same for Item 1A;
  ``prior=True`` returns the *second* most recent 10-K.
- ``extract_10k_risks_diff(symbol)`` — fetches both years in one
  ``fetch_edgar`` round-trip, splits each Item 1A into paragraphs, and
  buckets each paragraph as added / removed / kept via fuzzy similarity
  so cosmetic edits ("we" → "the Company") don't get flagged as new
  risks. Returns ``Risk10KDiff``. The agent reads only the small
  ``added_paragraphs`` list to write a high-confidence "what's new in
  risks" section — anti-hallucination wins over "let the LLM compare
  two ~50KB texts".

All three share ``ten_k_parse.section_text`` for the flat-text anchor pipeline;
the diff path additionally uses ``ten_k_parse.section_paragraphs`` for the
paragraph splits the diff operates on.

## Why a different output shape from the data tools

This tool returns ``Extracted10KSection`` (Pydantic) rather than
``dict[str, Claim]``. The output is multi-page prose that the agent
feeds *to* the synth call as input data — it's not a list of factual
data points. Citation metadata (accession, filed_at, primary_doc_url)
is preserved on the model so the agent can construct Source records
for whatever Claims its synth call ends up emitting in the Business
or Risks sections of the report.

## What's deferred (called out for future PRs)

- LLM-based extraction fallback when regex fails on unusual filers.
- Pre-computed summaries (extract moat / segments / customer
  concentration as separate Claims). The agent does this at synth
  time from raw text.
- Other Items (7 MD&A, 8 financials, etc.). Separate scope.

The parse and the anchors are in ``ten_k_parse``, the paragraph diff in
``ten_k_diff``; this module fetches the filings and assembles the results.
"""
from __future__ import annotations

from typing import Any

from app.core.observability import log_external_call
from app.schemas.ten_k import Extracted10KSection, Risk10KDiff, RiskCategory
from app.services.edgar import fetch_edgar
from app.services.risk_categorizer import categorize_risk_paragraphs
from app.services.ten_k_diff import paragraph_diff
from app.services.ten_k_parse import (
    SECTION_TITLES,
    FlatFiling,
    flat_filing,
    on_ten_k_thread,
    section_paragraphs,
    section_text,
)

# ── Async entry points ────────────────────────────────────────────────


async def _extract_from_filing_index(
    symbol: str,
    *,
    section_id: str,
    filing_index: int,
    edgar_provider: str,
) -> Extracted10KSection | None:
    """
    Shared coordination layer: fetch ``filing_index + 1`` 10-Ks via
    fetch_edgar (with text), pick the ``filing_index``-th, extract the
    requested section, return as ``Extracted10KSection`` or None.

    Wrapped in ``log_external_call`` so the observability stream
    records whether extraction succeeded — important for measuring
    regex hit-rate against real filers without instrumenting an
    additional layer.
    """
    target = symbol.upper()
    section_label = (
        "ten_k_business" if section_id == "Item 1" else "ten_k_risks"
    )
    service_id = f"{edgar_provider}.{section_label}"

    with log_external_call(
        service_id,
        {
            "symbol": target,
            "edgar_provider": edgar_provider,
            "section_id": section_id,
        },
    ) as call:
        # Fetch enough filings to cover the requested index. recent_n is
        # filing_index+1 (1 for current, 2 for prior, etc.).
        filings = await fetch_edgar(
            target,
            form_type="10-K",
            recent_n=filing_index + 1,
            include_text=True,
            provider=edgar_provider,
        )

        if len(filings) <= filing_index:
            call.record_output({"extracted": False, "reason": "no_filing_at_index"})
            return None

        filing = filings[filing_index]
        if not filing.primary_doc_text:
            call.record_output({"extracted": False, "reason": "no_text"})
            return None

        flat = await flat_filing(filing.primary_doc_text)
        text = section_text(flat.text, section_id=section_id)
        if text is None:
            call.record_output({"extracted": False, "reason": "anchors_not_found"})
            return None

        call.record_output({"extracted": True, "char_count": len(text)})

    return Extracted10KSection(
        symbol=target,
        accession=filing.accession,
        filed_at=filing.filed_at,
        period_of_report=filing.period_of_report,
        section_id=section_id,
        section_title=SECTION_TITLES[section_id],
        text=text,
        char_count=len(text),
        primary_doc_url=filing.primary_doc_url,
    )


async def extract_10k_business(
    symbol: str,
    *,
    edgar_provider: str = "sec",
) -> Extracted10KSection | None:
    """Extract Item 1 (Business) from the most recent 10-K. None on miss."""
    return await _extract_from_filing_index(
        symbol,
        section_id="Item 1",
        filing_index=0,
        edgar_provider=edgar_provider,
    )


async def extract_10k_risks(
    symbol: str,
    *,
    prior: bool = False,
    edgar_provider: str = "sec",
) -> Extracted10KSection | None:
    """
    Extract Item 1A (Risk Factors).

    ``prior=False`` (default): most recent 10-K. ``prior=True``: the
    second most recent. For year-over-year "what's new in risks"
    analysis, prefer ``extract_10k_risks_diff`` — it does the
    paragraph-level diff mechanically rather than asking the agent to
    compare two ~50KB texts at synth time.
    """
    return await _extract_from_filing_index(
        symbol,
        section_id="Item 1A",
        filing_index=1 if prior else 0,
        edgar_provider=edgar_provider,
    )


def _filing_to_section(
    filing: Any,
    flat: FlatFiling,
    *,
    section_id: str,
    symbol: str,
) -> Extracted10KSection | None:
    """Pure conversion: ``EdgarFiling`` (and its parse) →
    ``Extracted10KSection``, or None when the section anchors don't
    match in the text."""
    text = section_text(flat.text, section_id=section_id)
    if text is None:
        return None
    return Extracted10KSection(
        symbol=symbol,
        accession=filing.accession,
        filed_at=filing.filed_at,
        period_of_report=filing.period_of_report,
        section_id=section_id,
        section_title=SECTION_TITLES[section_id],
        text=text,
        char_count=len(text),
        primary_doc_url=filing.primary_doc_url,
    )


async def extract_10k_risks_diff(
    symbol: str,
    *,
    edgar_provider: str = "sec",
) -> Risk10KDiff | None:
    """
    Year-over-year diff of Item 1A across the two most recent 10-Ks.

    Mechanical paragraph-level diff with fuzzy match (default 0.6
    similarity) so cosmetic edits don't get flagged as new risks. The
    agent reads only ``added_paragraphs`` to write a high-confidence
    "what's new in risks" section — citation discipline preserved
    because each new paragraph is an exact substring of ``current.text``.

    Returns None when fewer than two 10-Ks are available, or when
    Item 1A can't be extracted from either filing. One ``fetch_edgar``
    round-trip; one ``log_external_call`` record (``sec.ten_k_risks_diff``).
    """
    target = symbol.upper()
    section_id = "Item 1A"
    service_id = f"{edgar_provider}.ten_k_risks_diff"

    with log_external_call(
        service_id,
        {"symbol": target, "edgar_provider": edgar_provider},
    ) as call:
        filings = await fetch_edgar(
            target,
            form_type="10-K",
            recent_n=2,
            include_text=True,
            provider=edgar_provider,
        )

        if len(filings) < 2:
            call.record_output({"available": False, "reason": "fewer_than_2_filings"})
            return None

        if not (filings[0].primary_doc_text and filings[1].primary_doc_text):
            call.record_output({"available": False, "reason": "extraction_failed"})
            return None
        current_flat = await flat_filing(filings[0].primary_doc_text)
        prior_flat = await flat_filing(filings[1].primary_doc_text)

        current_section = _filing_to_section(
            filings[0], current_flat, section_id=section_id, symbol=target
        )
        prior_section = _filing_to_section(
            filings[1], prior_flat, section_id=section_id, symbol=target
        )
        if current_section is None or prior_section is None:
            call.record_output({"available": False, "reason": "extraction_failed"})
            return None

        current_paras = (
            section_paragraphs(current_flat.paragraphs, section_id=section_id)
            or []
        )
        prior_paras = (
            section_paragraphs(prior_flat.paragraphs, section_id=section_id)
            or []
        )
        # CPU-bound: RIVN's ~550 paragraphs a side take ~0.7 CPU-seconds,
        # ~16 s on a Fly shared CPU throttled to 1/16 of a core.
        added, removed, kept_count = await on_ten_k_thread(
            paragraph_diff, current_paras, prior_paras
        )

        # Phase 4.3.B — Haiku-categorize each added/removed paragraph
        # into one of 9 RiskCategory buckets. Short-circuits to {}
        # internally when both lists are empty (no LLM cost on stable
        # disclosures). Catches any failure (rate limit, network,
        # malformed schema response) and falls back to {} so the
        # research report still ships with the aggregate counts intact.
        category_deltas: dict[RiskCategory, int] = {}
        try:
            category_deltas = await categorize_risk_paragraphs(added, removed)
        except Exception:
            # Logged as part of the existing log_external_call frame —
            # outcome stays "ok" because the diff itself succeeded.
            category_deltas = {}

        call.record_output(
            {
                "available": True,
                "added_count": len(added),
                "removed_count": len(removed),
                "kept_count": kept_count,
                "category_buckets": len(category_deltas),
            }
        )

    return Risk10KDiff(
        symbol=target,
        current=current_section,
        prior=prior_section,
        added_paragraphs=added,
        removed_paragraphs=removed,
        kept_paragraph_count=kept_count,
        char_delta=current_section.char_count - prior_section.char_count,
        category_deltas=category_deltas,
    )


# Re-exported so tests can monkey-patch ``fetch_edgar`` at this module's
# import boundary (the same pattern form_4 uses).
__all__ = [
    "Extracted10KSection",
    "Risk10KDiff",
    "extract_10k_business",
    "extract_10k_risks",
    "extract_10k_risks_diff",
    "fetch_edgar",  # noqa: F822 — surfaced for monkeypatch in tests
]
