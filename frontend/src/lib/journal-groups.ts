/**
 * The trade journal's positions grouped six ways, for "What works": by
 * structure, underlying, days to expiry when opened, time held, time of day
 * opened (New York) and weekday opened. Each group adds up its positions
 * closed in full: count, win rate, total and average realized P&L. Worked
 * out in the page from the positions the server sends, never stored.
 */
import { closedInFull } from "./journal-stats";
import { isEarlyClose } from "./market-calendar";
import type { JournalPosition } from "./owner-schemas";

export type Dimension = "structure" | "underlying" | "dte" | "held" | "session" | "weekday";

export const DIMENSIONS: { id: Dimension; label: string }[] = [
  { id: "structure", label: "Structure" },
  { id: "underlying", label: "Ticker" },
  { id: "dte", label: "Days to expiry" },
  { id: "held", label: "Time held" },
  { id: "session", label: "Time opened" },
  { id: "weekday", label: "Weekday" },
];

/** Below this many positions, a group's figures are a small sample. */
export const SMALL_GROUP = 5;

export interface Group {
  label: string;
  count: number;
  wins: number;
  winRate: number;
  total: number;
  average: number;
  small: boolean;
}

const DAY_MS = 86_400_000;
const toUtcDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** Days from the trading day opened to the nearest option expiry; null for shares. */
export function dteAtOpen(p: JournalPosition): number | null {
  const opened = p.opened_on ?? p.opened_at?.slice(0, 10);
  const expiries = p.legs.map((leg) => leg.expiry).filter((e): e is string => e !== null);
  if (!opened || expiries.length === 0) return null;
  const nearest = expiries.sort()[0];
  return Math.round((toUtcDay(nearest) - toUtcDay(opened)) / DAY_MS);
}

const NEW_YORK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const OPEN = 570; // 9:30, in minutes
const CLOSE = 960; // 16:00
const EARLY_CLOSE = 780; // 13:00, on NYSE's half days

/** Where in New York's session the opening fill came. */
export function openedSession(p: JournalPosition): string {
  if (!p.opened_at) return "unknown";
  const when = new Date(p.opened_at);
  if (Number.isNaN(when.getTime())) return "unknown";
  const parts = NEW_YORK.formatToParts(when);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((x) => x.type === type)?.value);
  const minutes = part("hour") * 60 + part("minute");
  const close = isEarlyClose(part("year"), part("month"), part("day")) ? EARLY_CLOSE : CLOSE;
  if (minutes < OPEN || minutes >= close) return "outside regular hours";
  if (minutes >= close - 30) return "last 30 minutes";
  if (minutes < OPEN + 30) return "first 30 minutes";
  if (minutes < 720) return "morning";
  if (minutes < 840) return "midday";
  return "afternoon";
}

function dteBucket(p: JournalPosition): string {
  const days = dteAtOpen(p);
  if (days === null) return "shares, no expiry";
  if (days <= 0) return "same day";
  if (days <= 7) return "1–7 days";
  if (days <= 30) return "8–30 days";
  if (days <= 90) return "31–90 days";
  return "over 90 days";
}

function heldBucket(p: JournalPosition): string {
  const days = p.days_held;
  if (days === null) return "unknown";
  if (days <= 0) return "same day";
  if (days === 1) return "1 day";
  if (days <= 5) return "2–5 days";
  if (days <= 20) return "6–20 days";
  return "over 20 days";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function weekday(p: JournalPosition): string {
  const opened = p.opened_on ?? p.opened_at?.slice(0, 10);
  return opened ? WEEKDAYS[new Date(toUtcDay(opened)).getUTCDay()] : "unknown";
}

/** How each dimension names a position's group, and the order of the groups
 * when they have one (null: best total first). */
const KEYS: Record<Dimension, { of: (p: JournalPosition) => string; order: string[] | null }> = {
  structure: { of: (p) => p.structure, order: null },
  underlying: { of: (p) => p.underlying, order: null },
  dte: { of: dteBucket, order: ["same day", "1–7 days", "8–30 days", "31–90 days", "over 90 days", "shares, no expiry"] },
  held: { of: heldBucket, order: ["same day", "1 day", "2–5 days", "6–20 days", "over 20 days", "unknown"] },
  session: {
    of: openedSession,
    order: ["first 30 minutes", "morning", "midday", "afternoon", "last 30 minutes", "outside regular hours", "unknown"],
  },
  weekday: { of: weekday, order: [...WEEKDAYS.slice(1), WEEKDAYS[0], "unknown"] },
};

/** The positions closed in full, grouped one way. */
export function groupPositions(positions: JournalPosition[], dimension: Dimension): Group[] {
  const { of, order } = KEYS[dimension];
  const sums = new Map<string, { count: number; wins: number; total: number }>();
  for (const p of closedInFull(positions)) {
    const label = of(p);
    const sum = sums.get(label) ?? { count: 0, wins: 0, total: 0 };
    sum.count += 1;
    sum.wins += (p.realized ?? 0) > 0 ? 1 : 0;
    sum.total += p.realized ?? 0;
    sums.set(label, sum);
  }
  const groups = [...sums].map(([label, s]) => ({
    label,
    count: s.count,
    wins: s.wins,
    winRate: s.wins / s.count,
    total: Math.round(s.total * 100) / 100,
    average: Math.round((s.total / s.count) * 100) / 100,
    small: s.count < SMALL_GROUP,
  }));
  if (order === null) return groups.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  return groups.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
}

/** The dimensions worth offering: a ticker grouping only across tickers. */
export function availableDimensions(positions: JournalPosition[]): { id: Dimension; label: string }[] {
  const tickers = new Set(closedInFull(positions).map((p) => p.underlying));
  return DIMENSIONS.filter((d) => d.id !== "underlying" || tickers.size > 1);
}
