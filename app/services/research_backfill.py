"""
Cached reports brought up to what the dashboard reads, without a rebuild:
the top-level name and sector, and the layout signals, for reports
cached before those fields existed. Both leave a populated value alone.

Split out of ``research_orchestrator``; the research route and the demo
run both over every report they serve from the cache.
"""
from __future__ import annotations

from app.schemas.research import LayoutSignals, ResearchReport
from app.services.research_layout_signals import derive_layout_signals

# Phase 4.3.X — descriptions used to identify the metadata claims the
# orchestrator lifts up at fresh-gen time. Held here as constants so the
# backfill helper stays in step if ``fundamentals_catalog.DESCRIPTIONS`` ever
# renames them (the test suite exercises both paths so drift fails loudly).
_FUNDAMENTALS_NAME_DESCRIPTION = "Company name"
_FUNDAMENTALS_SECTOR_DESCRIPTION = "Resolved sector tag"


def backfill_top_level_metadata(report: ResearchReport) -> ResearchReport:
    """Lift name + sector from fundamentals claims when the top-level
    fields are absent.

    Pre-Phase-4.1 cached reports were generated before ``ResearchReport``
    grew top-level ``name`` / ``sector`` fields, so the JSONB rows still
    on disk have those as ``None`` even though the underlying claims
    are present. The dashboard hero card reads top-level only — without
    this backfill, AAPL renders as "—" until the cache row ages out.

    The helper is a no-op when:
    - both top-level fields are already set (never overwrite a fresh
      value with a stale claim);
    - the underlying claims aren't in any section (e.g. the
      orchestrator failed to fan out to fetch_fundamentals).

    Returns a possibly-replaced ``ResearchReport``; never mutates input.
    """
    if report.name is not None and report.sector is not None:
        return report

    backfilled_name = report.name
    backfilled_sector = report.sector

    if backfilled_name is None or backfilled_sector is None:
        for section in report.sections:
            for claim in section.claims:
                if (
                    backfilled_name is None
                    and claim.description == _FUNDAMENTALS_NAME_DESCRIPTION
                    and isinstance(claim.value, str)
                ):
                    backfilled_name = claim.value
                if (
                    backfilled_sector is None
                    and claim.description == _FUNDAMENTALS_SECTOR_DESCRIPTION
                    and isinstance(claim.value, str)
                ):
                    backfilled_sector = claim.value
                if (
                    backfilled_name is not None
                    and backfilled_sector is not None
                ):
                    break
            if (
                backfilled_name is not None
                and backfilled_sector is not None
            ):
                break

    if (
        backfilled_name == report.name
        and backfilled_sector == report.sector
    ):
        return report

    return report.model_copy(
        update={"name": backfilled_name, "sector": backfilled_sector}
    )


def backfill_layout_signals(report: ResearchReport) -> ResearchReport:
    """Recompute ``layout_signals`` from claim values for cached
    pre-4.5 reports.

    Phase 4.5.A. Pre-4.5 cached JSONB rows have ``layout_signals=
    LayoutSignals()`` (the healthy default), which silently broke
    adaptive layouts on cache hits — a Rivian report from before the
    derivation existed would render as healthy.

    Trust-the-cache rule: if the report's ``layout_signals`` is
    *anything other than* the healthy default, leave it alone. The
    only case worth backfilling is "field is at the healthy default,
    which might mean genuinely healthy or might mean pre-4.5 cache row
    that never had a derivation". When current == default, re-derive;
    if the derivation still returns default, fast-path identity so
    callers can ``backfilled is report``.
    """
    if report.layout_signals != LayoutSignals():
        # Trust the cache — never overwrite a populated value.
        return report
    fresh_signals = derive_layout_signals(report)
    if fresh_signals == report.layout_signals:
        return report
    return report.model_copy(update={"layout_signals": fresh_signals})
