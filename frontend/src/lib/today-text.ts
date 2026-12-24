/**
 * The Today page's words (the front-door plan's step 3): the index cards,
 * each ETF's change on the day and a sentence on its IV against what it
 * moved. Every number comes from the options report; the wording is fixed
 * here, and nothing reads market direction into a figure.
 */
import type { OptionsReport } from "./options-schemas";
import { type Sentence, dateLabel } from "./options-text";

/** The cards, in order: the three indexes the owner trades options on. */
export const INDEX_CARDS = [
  { symbol: "SPY", tracks: "S&P 500" },
  { symbol: "QQQ", tracks: "Nasdaq 100" },
  { symbol: "IWM", tracks: "Russell 2000" },
] as const;

const MINUS = "\u2212";
/** Under half a point apart, IV and realized read as level. */
const LEVEL_POINTS = 0.5;

export interface DayChange {
  /** "+0.50%", "−1.00%"; "0.00%" with no sign when it rounds to nothing. */
  text: string;
  direction: "up" | "down" | "flat";
  /** "today" in a session; "on Nov 13" for a session's close. */
  when: string;
}

/** The quote's session date in New York, as "2026-11-13". */
function sessionDate(quotedAtIso: string): string {
  return new Date(quotedAtIso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** The price against the previous session's close: the quote session's change. */
export function dayChange(report: Pick<OptionsReport, "spot" | "previous_close" | "at_close" | "quoted_at">): DayChange | null {
  const { spot, previous_close: previous } = report;
  if (spot === null || previous === null || previous <= 0) return null;
  // The sign is taken after rounding, so a change of −0.001% isn't "−0.00%".
  const rounded = Math.round((spot / previous - 1) * 10_000) / 100;
  const direction = rounded > 0 ? "up" : rounded < 0 ? "down" : "flat";
  const sign = direction === "up" ? "+" : direction === "down" ? MINUS : "";
  return {
    text: `${sign}${Math.abs(rounded).toFixed(2)}%`,
    direction,
    when: report.at_close ? `on ${dateLabel(sessionDate(report.quoted_at))}` : "today",
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** 30-day IV against what the ETF moved over the last 20 sessions. */
export function ivGapSentence(report: Pick<OptionsReport, "symbol" | "iv30" | "rv20">): Sentence | null {
  const { iv30, rv20, symbol } = report;
  if (iv30 === null || rv20 === null) return null;
  const gap = (iv30 - rv20) * 100;
  const moved = [{ strong: pct(rv20) }, ` ${symbol} moved over 20 sessions`];
  if (Math.abs(gap) < LEVEL_POINTS) return ["30-day IV is about the ", ...moved, "."];
  const above = gap > 0;
  return [
    "30-day IV is ",
    { strong: `${Math.abs(gap).toFixed(1)} points ${above ? "above" : "below"}` },
    " the ",
    ...moved,
    `: options price ${above ? "more" : "less"} movement than it has had.`,
  ];
}
