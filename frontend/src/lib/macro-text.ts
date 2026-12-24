/**
 * The options page's macro events and VIX curve (ADR 0008, amended
 * 2026-12-23): a normal day's move to set each event's against, the
 * sentence on the biggest one, and which of Cboe's indexes a ticker's term
 * structure is set beside. Figures are the server's; nothing here reads
 * direction into one.
 */
import type { VolPoint } from "./schemas";
import type { MacroEventMove } from "./options-schemas";
import { type Sentence, dateLabel } from "./options-text";

const EXPECTED_ABS = Math.sqrt(2 / Math.PI); // the expected absolute move per standard deviation
const SESSIONS_A_YEAR = 252;

/** A normal session's expected absolute move, from the base volatility
 *  the server read with the events taken out. */
export function normalDayMove(baseVol: number | null): number | null {
  return baseVol === null ? null : (EXPECTED_ABS * baseVol) / Math.sqrt(SESSIONS_A_YEAR);
}

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

/** "Fri, Jan 8": an event's day. */
export function weekdayLabel(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** "Jobs report" → "jobs report"; "CPI" and "FOMC decision" keep theirs. */
export function inSentence(label: string): string {
  const first = label.split(" ")[0];
  return first === first.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** The biggest move priced over an event, against a normal day's. */
export function macroSentence(events: readonly MacroEventMove[]): Sentence | null {
  const priced = events.filter((e): e is MacroEventMove & { implied_move: number } => e.implied_move !== null);
  if (priced.length === 0) return null;
  const top = priced.reduce((a, b) => (b.implied_move > a.implied_move ? b : a));
  const parts: Sentence = [
    "Options price the biggest move for the ",
    { strong: inSentence(top.label) },
    ` on ${dateLabel(top.day)}: `,
    { strong: `±${pct(top.implied_move)}` },
  ];
  const normal = normalDayMove(top.base_vol);
  if (normal !== null && normal > 0) {
    parts.push(`, ${(top.implied_move / normal).toFixed(1)} times a normal day's `, { strong: `±${pct(normal)}` });
  }
  parts.push(".");
  return parts;
}

/** Which index family a ticker's own term structure is set beside. */
const TRACKED: Record<string, string> = { SPY: "S&P 500", QQQ: "Nasdaq-100" };

export interface VolCurve {
  tracks: string;
  points: { label: string; days: number; iv: number }[];
}

/** Cboe's indexes computed from the options of the index ``symbol`` tracks,
 *  as fractions by days; none for a ticker that isn't SPY or QQQ. */
export function volCurveFor(symbol: string, curve: readonly VolPoint[]): VolCurve | null {
  const tracks = TRACKED[symbol.toUpperCase()];
  if (!tracks) return null;
  const points = curve
    .filter((p) => p.tracks === tracks)
    .map((p) => ({ label: p.label, days: p.days, iv: p.value / 100 }))
    .sort((a, b) => a.days - b.days);
  return points.length > 0 ? { tracks, points } : null;
}
