"""
The derived claims' shared inputs and helpers: reading a tool's claims,
trailing and year-apart figures, and stamping a computed claim with its
formula. ``research_derived`` (today's comparisons) and
``research_derived_history`` (against the company's own past, and
insiders) build on them; the rules both follow are in
``research_derived``'s docstring.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from app.schemas.research import Claim, ClaimHistoryPoint, ClaimUnit, Source

DERIVED_TOOL = "computed.analytics"
QUARTERS_PER_YEAR = 4
# Sectors whose balance sheet is the product (see module docstring).
BALANCE_SHEET_SECTORS = frozenset({"banks"})

Claims = Mapping[str, Claim]


def claims_of(output: Any) -> Claims:
    return output if isinstance(output, Mapping) else {}


def number_of(claims: Claims, key: str) -> float | None:
    claim = claims.get(key)
    if claim is None:
        return None
    v = claim.value
    if isinstance(v, bool) or not isinstance(v, int | float):
        return None
    return float(v)


def is_bank_claims(claims: Claims) -> bool:
    sector = claims.get("sector_tag")
    return sector is not None and sector.value in BALANCE_SHEET_SECTORS


def is_balance_sheet_business(fundamentals: Any) -> bool:
    """Whether ``fetch_fundamentals``' output tags a bank (see module docstring)."""
    return is_bank_claims(claims_of(fundamentals))


def history_of(claims: Claims, key: str) -> list[ClaimHistoryPoint]:
    claim = claims.get(key)
    return list(claim.history) if claim is not None else []


def ttm_of(claims: Claims, key: str) -> float | None:
    """Sum of the last four quarterly points (trailing twelve months)."""
    points = history_of(claims, key)
    if len(points) < QUARTERS_PER_YEAR:
        return None
    return sum(p.value for p in points[-QUARTERS_PER_YEAR:])


def year_apart(claims: Claims, key: str) -> tuple[ClaimHistoryPoint, ClaimHistoryPoint] | None:
    """The latest point and the same quarter one year earlier."""
    points = history_of(claims, key)
    if len(points) <= QUARTERS_PER_YEAR:
        return None
    return points[-QUARTERS_PER_YEAR - 1], points[-1]


def newest_fetch(*sources: Claims) -> datetime:
    """Newest fetch time among the inputs — when the derivation became true."""
    times = [c.source.fetched_at for claims in sources for c in claims.values()]
    return max(times) if times else datetime.now(UTC)


def derived_claim(
    description: str,
    value: float,
    unit: ClaimUnit,
    formula: str,
    *inputs: Claims,
) -> Claim:
    return Claim(
        description=description,
        value=value,
        unit=unit,
        source=Source(tool=DERIVED_TOOL, fetched_at=newest_fetch(*inputs), detail=formula),
    )


def gap_to_median(today: float, gap: float, median_name: str) -> str:
    """The end of a "vs median" description: today's figure and the
    direction in words ("today 24.38, above the median by"), so the prose
    copies both from one line instead of reading a sign. On 2026-11-14
    the Disney prose gave the median as today's figure and called a
    discount "above"."""
    if gap == 0:
        return f"today {today:.2f}, level with the {median_name}"
    return f"today {today:.2f}, {'above' if gap > 0 else 'below'} the {median_name} by"


def ratio_of(numerator: float | None, denominator: float | None) -> float | None:
    """numerator / denominator, only over a positive denominator."""
    if numerator is None or denominator is None or denominator <= 0:
        return None
    return numerator / denominator

