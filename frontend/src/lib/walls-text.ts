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

/** How far a strike sits from the price: "+1.6%", "−0.5%". */
export function awayFromPrice(strike: number, spot: number): string {
  const gap = (strike / spot - 1) * 100;
  return `${gap < -0.05 ? "−" : "+"}${Math.abs(gap).toFixed(1)}%`;
}

export function putsPerCall(sum: WindowSum): string {
  return sum.callTotal > 0 ? (sum.putTotal / sum.callTotal).toFixed(2) : "—";
}

/** "2.10M contracts open over 2 expiries: most calls above the price at
 * $740 (+1.6%), most puts below it at $725 (−0.5%)." */
export function wallsSentence(symbol: string, sum: WindowSum, w: Walls, spot: number): string {
  const n = sum.expiries.length;
  if (n === 0) return `${symbol} lists no expiry in this window.`;
  const open = `${compactCount(sum.callTotal + sum.putTotal)} contracts open over ${n} ${n === 1 ? "expiry" : "expiries"}`;
  const ceiling =
    w.call === null ? "no calls open above the price" : `most calls above the price at ${strikeLabel(w.call)} (${awayFromPrice(w.call, spot)})`;
  const floor = w.put === null ? "no puts open below it" : `most puts below it at ${strikeLabel(w.put)} (${awayFromPrice(w.put, spot)})`;
  return `${open}: ${ceiling}, ${floor}.`;
}
