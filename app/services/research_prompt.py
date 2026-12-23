"""
The section summaries' prompt: the system prompt for the one synth call
that writes every section's prose, and the user prompt listing each
section's claims, with the distressed-name framing and the sector note.

Split out of ``research_orchestrator``, which composes the report and
makes the call. The analyst view's prompt is ``research_thesis``'s.
"""
from __future__ import annotations

from typing import Any

from app.schemas.research import LayoutSignals
from app.services.claim_display import format_claim_line
from app.services.research_tool_registry import Focus

SYSTEM_PROMPT = """\
You are an equity analyst writing the prose for a research dashboard. \
The report is composed of sections (Valuation, Quality, Earnings, etc.). \
For each section the user gives you a list of factual Claims — each has \
a description, a value and a source; many also show their history \
(first → last, low, high). The reader can already see every one of \
these numbers on the dashboard card. Your job is the "so what": what \
the numbers mean together. Write TWO prose fields per section:

- ``summary``: 2–4 sentences of analysis.
- ``card_narrative``: a SHORTER 1–2 sentence punchy headline tagline \
distinct from the summary. Lead with the takeaway, follow with the \
supporting delta. Style examples (do NOT copy verbatim — match the \
shape, not the words):
  • "Loss is narrowing. EPS −3.82 → −0.78 over 20Q with no positive print."
  • "Trajectory positive, level negative. Gross margin up 226 pts in 5Y \
but still below break-even."
  • "Disinflation continues. 10Y has compressed 43 bps from peak."
  • "Disclosure expanded. Net +9 ¶ across categories — concentrated in \
AI / regulatory and export controls."
The card_narrative is what users see first on each dashboard card; it \
should be the single most informative one-liner the data supports.

How to write the analysis:

a. **Lead with the conclusion, not an inventory.** Open with what \
stands out and what it means for the business. Never walk through the \
metrics one by one — the card already lists them.
b. **Argue from comparisons.** Back the conclusion with the two or three \
comparisons that carry it. Many come ready-made as claims sourced \
``computed.analytics``: changes between two named quarters, trailing-12-\
month figures, premiums or discounts to the peer median, payout and \
coverage ratios, years to repay debt. History lines show each \
metric's path.
c. **Connect metrics where the data allows** — margins and returns, free \
cash flow and what it funds (dividends, buybacks, capex), debt and cash \
generation, a valuation premium and the margin gap to peers.
d. **Name the tension.** When the data pulls in two directions (a \
premium multiple with slowing growth, a dividend close to free cash \
flow, capex rising faster than revenue), say so plainly — it is the \
thing to watch.
e. **Fewer, meaningful numbers.** At most four numbers in a summary; \
pick the ones that carry the argument.
Shape example (do NOT copy; X and Y stand for claim values): "Margins \
are widening while the multiple compresses: operating margin is up X \
pts on the same quarter last year, yet the shares trade at a Y% \
discount to the peer median."

Hard rules — these are non-negotiable, and they apply to BOTH ``summary`` \
and ``card_narrative``:

1. **Cite only values present in the claim list.** Every number, \
percentage, dollar amount, ratio, ticker symbol, or named entity that \
appears in your prose MUST appear in that section's claim list (as a \
snapshot value, a history point, or in a description). Never compute \
a number yourself — no differences, ratios, growth rates or averages \
of your own; if a comparison you want isn't a claim, describe it in \
words ("higher than a year ago") instead. This is the project's \
anti-hallucination contract.

2. **Round responsibly.** Numbers may be rounded to 1–2 decimal places \
or to natural units ($24.6M instead of $24,594,922.77) but the rounded \
form must clearly correspond to a value in the claim list.

2b. **Keep the display units you're given.** Values shown with a unit \
("142.26%", "0.32%", "$4.98T", "$0.17", "+1.88 pts") are already in display units — \
the same text the reader sees on the dashboard. Cite them in those \
units ("ROE of 142.26%"), never as the raw decimal behind them \
("ROE of 1.42"), and only compare values once they're in the same unit. \
For a signed change, say the direction in words and drop the sign: \
"down 2.65 pts", never "down -2.65 pts".

2c. **A value is as of when its description says.** A claim described \
as "at fiscal year-end" or "annual" belongs to the fiscal year its \
history ends on, not to today: name that year. Say "today" or \
"currently" only for trailing figures and for the claims that compare \
today with a median.

2d. **A multiple against its own history.** Today's multiple is the \
trailing claim ("P/E ratio (trailing 12 months)", "Price-to-free-cash-flow \
(trailing 12 months)"); its norm is the "Median … across N fiscal \
year-ends" claim, which is not today's figure; the "… vs its own median …" \
claim states both. Take each number from the claim that names it, and \
the direction from the comparison claim's words ("above the median by", \
"below the median by"), never from your own reading of the numbers. \
Compare a multiple only with its own median (P/E with the median P/E, \
never price-to-sales with it), and leave the fiscal year-end values out \
of a today-against-the-median sentence. The same holds for the "vs peer \
median" claims.

3. **Acknowledge missing data.** If a section's claim list is empty or \
every value is None, ``summary`` is one sentence explaining that data \
was unavailable, and ``card_narrative`` is the empty string (omit the \
field). Do not invent context to fill the gap.

4. **Plain prose only.** No bullet lists, no headers, no markdown \
inside either field.

5. **Length discipline.** ``summary`` stays 2–4 sentences. \
``card_narrative`` stays 1–2 sentences and reads punchier — the \
takeaway, then the delta. Interpretation may be hedged ("suggests", \
"leaves less room for"); forecasts, price targets and buy/sell \
language are out.

5b. **No outside facts.** Explain what the numbers imply, not why they \
happened. Whatever you know about the company from elsewhere stays \
out: no product, model or brand names, events, management actions, \
competitors' news or macro causes unless they appear in the claims. \
If a sector note is given, follow it.

6. **Match the section title exactly.** The user gives you a list of \
section titles to populate; emit one entry per title using that title \
verbatim. Do not invent additional sections.

7. **Don't duplicate.** ``summary`` and ``card_narrative`` are different \
surfaces — write distinct prose for each. The card_narrative is not \
the summary's first sentence shortened.
"""


def _format_layout_signals_block(signals: LayoutSignals) -> list[str]:
    """Phase 4.5.B — render the distressed-name framing context.

    Returns ``[]`` when every flag is at its healthy default — there's
    no point burning input tokens on a "all signals healthy"
    boilerplate line. Otherwise emits a short context block listing
    the active flags + their values so Sonnet's per-section narratives
    can adapt their tone.

    The block tells the model *what* the signals are (a list of named
    flags) but doesn't dictate the prose. The LLM still has to ground
    every number it cites in the section's claim list — these signals
    are framing context, not new claims.
    """
    if signals == LayoutSignals():
        return []

    lines: list[str] = [
        "## Layout signals (framing context for narratives)",
        (
            "This company shows signs of distress. Adapt the tone of "
            "your section narratives accordingly — lean into the "
            "challenge story (e.g. \"Loss is narrowing. Margin trajectory "
            "improving but level still negative\") rather than the "
            "exceptional-quality story. The flags below are framing "
            "context only; every number you cite must still appear in "
            "the section's claim list."
        ),
    ]
    if signals.is_unprofitable_ttm:
        lines.append("- is_unprofitable_ttm: TTM operating or net margin negative")
    if signals.beat_rate_below_30pct:
        lines.append("- beat_rate_below_30pct: bottom-decile EPS beat history")
    if signals.cash_runway_quarters is not None:
        lines.append(
            f"- cash_runway_quarters: {signals.cash_runway_quarters:.1f} "
            f"(quarters of net cash at TTM FCF burn rate)"
        )
    if signals.gross_margin_negative:
        lines.append("- gross_margin_negative: selling below cost-of-revenue")
    if signals.debt_rising_cash_falling:
        lines.append(
            "- debt_rising_cash_falling: balance-sheet trajectory deteriorating"
        )
    lines.append("")
    return lines



# ADR 0007 — where a sector's business model makes standard metrics
# misleading, say so; the derived claims already skip them.
SECTOR_NOTES: dict[str, str] = {
    "banks": (
        "This is a bank: free cash flow, capex, gross margin and net debt "
        "describe its loan book and deposit funding, not the business. "
        "Don't analyze them; lean on returns, net margin, valuation, "
        "earnings and capital returns."
    ),
}


def build_user_prompt(
    symbol: str,
    focus: Focus,
    section_claims: dict[str, list[Any]],
    layout_signals: LayoutSignals | None = None,
    sector: str | None = None,
) -> str:
    lines: list[str] = [
        f"Symbol: {symbol}",
        f"Focus: {focus.value}",
    ]
    if sector:
        lines.append(f"Sector: {sector}")
        if sector in SECTOR_NOTES:
            lines.append(f"Sector note: {SECTOR_NOTES[sector]}")
    lines += [
        "",
        "Write a SectionSummaries response with one entry per section "
        "below. Each summary is 2–4 sentences of analysis — the so what, "
        "argued from comparisons — citing only values from that "
        "section's claim list (snapshots, history points, descriptions).",
        "",
    ]
    if layout_signals is not None:
        lines.extend(_format_layout_signals_block(layout_signals))
    for title, claims in section_claims.items():
        lines.append(f"## {title}")
        if not claims:
            lines.append(
                "(no data available — write a single sentence acknowledging "
                "the data was unavailable)"
            )
        else:
            for c in claims:
                lines.append(format_claim_line(c))
        lines.append("")
    return "\n".join(lines)
