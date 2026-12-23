/**
 * The walls page's words, written in code from the figures (no prompt):
 * one sentence above each chart and the stats' labels.
 */
import { compactCount } from "./options-text";
import type { Walls, WindowSum } from "./walls";

/** A strike as it's listed: "$740", "$132.5". */
export function strikeLabel(strike: number): string {
  return `$${strike}`;
}

/** How far a strike sits from the price: "+1.6%", "−0.5%", and "0.0%",
 * unsigned, for a gap that rounds to nothing. */
export function awayFromPrice(strike: number, spot: number): string {
  const gap = (strike / spot - 1) * 100;
  const shown = Math.abs(gap).toFixed(1);
  if (shown === "0.0") return "0.0%";
  return `${gap < 0 ? "−" : "+"}${shown}%`;
}

export function putsPerCall(sum: WindowSum): string {
  return sum.callTotal > 0 ? (sum.putTotal / sum.callTotal).toFixed(2) : "—";
}

/** "2.10M contracts open across every strike of 2 expiries. Within 10% of
 * the price, most calls above it are at $740 (+1.6%), and most puts below
 * it are at $725 (−0.5%)." The count is every strike's, the walls the range's:
 * the sentence says so, since a bigger pile further out isn't a wall here. */
export function wallsSentence(symbol: string, sum: WindowSum, w: Walls, spot: number, range: number): string {
  const n = sum.expiries.length;
  if (n === 0) return `${symbol} lists no expiry in this window.`;
  const open = `${compactCount(sum.callTotal + sum.putTotal)} contracts open across every strike of ${n} ${n === 1 ? "expiry" : "expiries"}.`;
  const within = `Within ${Math.round(range * 100)}% of the price,`;
  const ceiling = w.call === null ? "no calls are open above it" : `most calls above it are at ${strikeLabel(w.call)} (${awayFromPrice(w.call, spot)})`;
  const floor = w.put === null ? "no puts are open below it" : `most puts below it are at ${strikeLabel(w.put)} (${awayFromPrice(w.put, spot)})`;
  return `${open} ${within} ${ceiling}, and ${floor}.`;
}
