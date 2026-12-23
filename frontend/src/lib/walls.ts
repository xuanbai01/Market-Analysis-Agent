/**
 * The walls page's arithmetic (the front-door plan, step 2): which stored
 * expiries fall in a window, their open interest added up strike by strike
 * near the price, and the walls.
 *
 * A window is chosen by days to expiry, as optioncharts.io's picker does
 * (≤1D, ≤7D, ≤30D, >30D), or is one expiry. The walls are a ceiling and a
 * floor: the strike above the price with the most calls open, and the one
 * below it with the most puts. Code computes; the page only draws.
 */
import type { ExpiryOpenInterest, OpenInterestByStrike } from "./options-schemas";

export type Window =
  | { kind: "within"; days: number }
  | { kind: "beyond"; days: number }
  | { kind: "expiry"; expiry: string };

/** The chips, in the order optioncharts.io shows them. */
export const WINDOWS: readonly { label: string; key: string; window: Window }[] = [
  { label: "≤1D", key: "1", window: { kind: "within", days: 1 } },
  { label: "≤7D", key: "7", window: { kind: "within", days: 7 } },
  { label: "≤30D", key: "30", window: { kind: "within", days: 30 } },
  { label: ">30D", key: "30+", window: { kind: "beyond", days: 30 } },
];

/** The tickers the page opens with: the two indexes and NVDA, the ones the
 * nightly run stores (OPTIONS_FULL_CHAIN_SYMBOLS). */
export const DEFAULT_TICKERS: readonly string[] = ["SPY", "QQQ", "NVDA"];
export const MAX_TICKERS = 6;
/** The ranges around the price the charts can span (shares of the price). */
export const RANGES: readonly number[] = [0.05, 0.1, 0.2];
export const DEFAULT_RANGE = 0.1;
const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "SPY,qqq, NVDA" from the URL: upper-cased tickers, once each, the bad
 * ones dropped; the defaults when none is left, so the page never opens empty. */
export function parseTickers(raw: string | null): string[] {
  const tickers = [...new Set((raw ?? "").split(",").map((t) => t.trim().toUpperCase()))].filter((t) => TICKER.test(t));
  return tickers.length > 0 ? tickers.slice(0, MAX_TICKERS) : [...DEFAULT_TICKERS];
}

/** A real calendar date in YYYY-MM-DD form: "2027-02-30" is shaped like one but isn't. */
function isDate(iso: string): boolean {
  if (!ISO_DATE.test(iso)) return false;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso;
}

/** A window from its URL key: a chip's key ("7"), or "e:YYYY-MM-DD" for one expiry; ≤7D otherwise. */
export function parseWindow(key: string | null): Window {
  if (key?.startsWith("e:") && isDate(key.slice(2))) return { kind: "expiry", expiry: key.slice(2) };
  return (WINDOWS.find((w) => w.key === key) ?? WINDOWS[1]).window;
}

export function windowKey(w: Window): string {
  if (w.kind === "expiry") return `e:${w.expiry}`;
  return WINDOWS.find((c) => c.window.kind === w.kind && c.window.days === w.days)?.key ?? "7";
}

/** A range from the URL ("10" is 10%): one the page offers, else 10%. */
export function parseRange(raw: string | null): number {
  const share = Number(raw) / 100;
  return RANGES.find((r) => Math.abs(r - share) < 1e-9) ?? DEFAULT_RANGE;
}

export function inWindow(e: ExpiryOpenInterest, w: Window): boolean {
  if (w.kind === "within") return e.days <= w.days;
  if (w.kind === "beyond") return e.days > w.days;
  return e.expiry === w.expiry;
}

export interface StrikePoint {
  strike: number;
  call: number;
  put: number;
}

export interface WindowSum {
  /** The expiries in the window, nearest first. */
  expiries: ExpiryOpenInterest[];
  /** Open interest by strike within the range shown, added over them. */
  points: StrikePoint[];
  /** Every strike's open interest over the window's expiries, not only the range's. */
  callTotal: number;
  putTotal: number;
  /** From every strike, and only when the window holds one expiry. */
  maxPain: number | null;
}

/** The window's open interest within ``range`` (a share of the price) of it. */
export function sumWindow(data: OpenInterestByStrike, w: Window, range: number): WindowSum {
  const expiries = data.expiries.filter((e) => inWindow(e, w));
  const byStrike = new Map<number, StrikePoint>();
  for (const e of expiries) {
    e.strikes.forEach((strike, i) => {
      if (Math.abs(strike / data.spot - 1) > range + 1e-9) return;
      const point = byStrike.get(strike) ?? { strike, call: 0, put: 0 };
      point.call += e.calls[i];
      point.put += e.puts[i];
      byStrike.set(strike, point);
    });
  }
  return {
    expiries,
    points: [...byStrike.values()].sort((a, b) => a.strike - b.strike),
    callTotal: expiries.reduce((t, e) => t + e.call_open_interest, 0),
    putTotal: expiries.reduce((t, e) => t + e.put_open_interest, 0),
    maxPain: expiries.length === 1 ? expiries[0].max_pain : null,
  };
}

export interface Walls {
  /** The strike above the price with the most calls open. */
  call: number | null;
  /** The strike below the price with the most puts open. */
  put: number | null;
}

/** The ceiling and the floor among ``points``; on a tie, the strike nearer the price. */
export function walls(points: readonly StrikePoint[], spot: number): Walls {
  const most = (side: "call" | "put", keep: (strike: number) => boolean): number | null => {
    let best: StrikePoint | null = null;
    for (const p of points) {
      if (!keep(p.strike) || p[side] <= 0) continue;
      const nearer = best !== null && p[side] === best[side] && Math.abs(p.strike - spot) < Math.abs(best.strike - spot);
      if (best === null || p[side] > best[side] || nearer) best = p;
    }
    return best?.strike ?? null;
  };
  return { call: most("call", (k) => k > spot), put: most("put", (k) => k < spot) };
}
