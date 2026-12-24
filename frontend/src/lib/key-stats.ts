/**
 * The options page's key stats (the front-door plan's step 4): the
 * arithmetic behind its ranges and averages, and its sentence. Every
 * figure comes from the options report; nothing here reads direction
 * into one.
 */
import type { OpenInterestTotal, OptionsReport } from "./options-schemas";
import { type Sentence, dateLabel } from "./options-text";

const MINUS = "\u2212";
const YEAR_MS = 365 * 86_400_000;
/** The sessions an average reaches back over. */
export const AVERAGE_SESSIONS = 30;

export interface Dated {
  date: string;
  value: number;
}

export interface SeriesRange {
  low: Dated;
  high: Dated;
  /** Points in the window. */
  sessions: number;
  /** The window's first date. */
  since: string;
}

/** The low and the high, with their dates, over the year before the last
 *  point; a tied extreme keeps its first date. None under two points. */
export function yearRange(points: readonly Dated[]): SeriesRange | null {
  if (points.length < 2) return null;
  const last = Date.parse(points[points.length - 1].date);
  const window = points.filter((p) => last - Date.parse(p.date) < YEAR_MS);
  if (window.length < 2) return null;
  let low = window[0];
  let high = window[0];
  for (const p of window) {
    if (p.value < low.value) low = p;
    if (p.value > high.value) high = p;
  }
  return { low, high, sessions: window.length, since: window[0].date };
}

/** Whether a range covers a whole year: its first point a year before its last. */
export function spansYear(points: readonly Dated[]): boolean {
  return points.length > 1 && Date.parse(points[points.length - 1].date) - Date.parse(points[0].date) >= YEAR_MS - 7 * 86_400_000;
}

export interface VersusAverage {
  latest: number;
  average: number;
  /** latest ÷ average − 1. */
  change: number;
  /** Sessions in the average. */
  sessions: number;
}

/** The last value against the mean of the up to ``window`` before it. None
 *  without a session before the last, or when nothing traded in them. */
export function versusAverage(values: readonly number[], window = AVERAGE_SESSIONS): VersusAverage | null {
  if (values.length < 2) return null;
  const latest = values[values.length - 1];
  const before = values.slice(Math.max(0, values.length - 1 - window), values.length - 1);
  const average = before.reduce((t, v) => t + v, 0) / before.length;
  if (!(average > 0)) return null;
  return { latest, average, change: latest / average - 1, sessions: before.length };
}

/** "+65%", "−5%"; whole percent, the sign taken after rounding. */
export function changeLabel(change: number): string {
  const rounded = Math.round(change * 100);
  return `${rounded > 0 ? "+" : rounded < 0 ? MINUS : ""}${Math.abs(rounded)}%`;
}

/** Where ``value`` sits from ``low`` to ``high``, 0 to 1; the middle of a range of nothing. */
export function rangePosition(low: number, high: number, value: number): number {
  if (!(high > low)) return 0.5;
  return Math.min(1, Math.max(0, (value - low) / (high - low)));
}

/** The report's IV30 history as dated points. */
export function ivPoints(report: Pick<OptionsReport, "history">): Dated[] {
  return report.history.points.map((p) => ({ date: p.date, value: p.iv30 }));
}

/** Each stored session's total, calls and puts together, for one measure. */
export function sessionTotals(history: readonly OpenInterestTotal[], measure: "open" | "traded"): number[] | null {
  if (measure === "open") return history.map((t) => t.call + t.put);
  const traded = history.map((t) => (t.call_volume === null || t.put_volume === null ? null : t.call_volume + t.put_volume));
  return traded.every((v): v is number => v !== null) ? traded : null;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function placement(value: number, range: SeriesRange): string {
  if (value > range.high.value) return "above every one of";
  if (value < range.low.value) return "below every one of";
  const at = rangePosition(range.low.value, range.high.value, value);
  return at >= 2 / 3 ? "near the high of" : at <= 1 / 3 ? "near the low of" : "near the middle of";
}

/** Where IV30 sits among the stored sessions, and how busy the last stored session was. */
export function keyStatsSentence(report: Pick<OptionsReport, "iv30" | "history" | "open_interest_history">): Sentence | null {
  const parts: Sentence = [];
  const range = yearRange(ivPoints(report));
  if (report.iv30 !== null && range) {
    const span = spansYear(ivPoints(report)) ? "the past 52 weeks" : `the ${range.sessions} sessions stored`;
    parts.push("IV30 of ", { strong: pct(report.iv30) }, ` is ${placement(report.iv30, range)} ${span}`);
  }
  const history = report.open_interest_history;
  const traded = sessionTotals(history, "traded");
  const busy = traded ? versusAverage(traded) : null;
  if (busy) {
    const session = dateLabel(history[history.length - 1].date);
    const words =
      Math.round(busy.change * 100) === 0
        ? ["about as many contracts as"]
        : [{ strong: `${Math.abs(Math.round(busy.change * 100))}% ${busy.change > 0 ? "more" : "fewer"}` }, " contracts than"];
    parts.push(parts.length > 0 ? "; on " : "On ", session, " options traded ", ...words, ` their ${busy.sessions}-session average`);
  }
  if (parts.length === 0) return null;
  parts.push(".");
  return parts;
}
