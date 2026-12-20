/**
 * Held to expiry: the server's comparison (``held_to_expiry``) of each
 * option position closed early with what holding it to its expiry would
 * have made, scoped to the underlying picked, added up and put into words.
 * Facts about past trades, nothing about what to do next.
 */
import type { HeldOut, HeldPosition, HeldToExpiry, JournalPosition } from "./owner-schemas";
import { usd } from "./positions-text";

const CENT = 0.005; // closer than this, the two came to the same

export interface HeldScope {
  positions: HeldPosition[];
  notYet: HeldOut[];
  leftOut: HeldOut[];
}

/** The comparison for one underlying ("" for all), newest close first. */
export function scopeHeld(data: HeldToExpiry, underlying: string): HeldScope {
  const keep = <T extends { underlying: string }>(rows: T[]) => (underlying ? rows.filter((r) => r.underlying === underlying) : [...rows]);
  const positions = keep(data.positions).sort((a, b) => (b.closed_on ?? "").localeCompare(a.closed_on ?? "") || a.id.localeCompare(b.id));
  return { positions, notYet: keep(data.not_yet), leftOut: keep(data.left_out) };
}

/** What closing early made over holding to expiry: negative when holding would have made more. */
export const earlyEdge = (p: HeldPosition): number => p.realized - p.held;

/** Whether a journal position is one the comparison covers: an option position closed in full by trades. */
export function closedEarly(p: JournalPosition): boolean {
  return p.status === "closed" && p.ended_by === "closed" && p.legs.some((leg) => leg.kind !== "stock");
}

export interface HeldSummary {
  count: number;
  /** Exact; ``edge`` is the difference of the two in whole dollars. */
  made: number;
  held: number;
  edge: number;
  earlyBetter: number;
  holdingBetter: number;
  same: number;
}

export function heldSummary(positions: HeldPosition[]): HeldSummary | null {
  if (positions.length === 0) return null;
  let made = 0;
  let held = 0;
  let earlyBetter = 0;
  let holdingBetter = 0;
  for (const p of positions) {
    made += p.realized;
    held += p.held;
    const edge = earlyEdge(p);
    if (edge > CENT) earlyBetter += 1;
    else if (edge < -CENT) holdingBetter += 1;
  }
  const count = positions.length;
  // In whole dollars, as the three figures show: +$616 against +$388 reads as
  // +$228, not the +$229 of the exact difference rounded on its own.
  const edge = Math.round(made) - Math.round(held);
  return { count, made, held, edge, earlyBetter, holdingBetter, same: count - earlyBetter - holdingBetter };
}

/** "Closing early made $20 more than holding to expiry would have, over 3 positions closed early." */
export function heldSentence(s: HeldSummary): string {
  const over = `${s.count} position${s.count === 1 ? "" : "s"} closed early`;
  if (Math.round(s.edge) > 0) return `Closing early made ${usd(s.edge)} more than holding to expiry would have, over ${over}.`;
  if (Math.round(s.edge) < 0) return `Holding to expiry would have made ${usd(-s.edge)} more than closing early, over ${over}.`;
  return `Over ${over}, closing early made about what holding to expiry would have.`;
}

/** Which did better, position by position. */
export function heldCountSentence(s: HeldSummary): string {
  if (s.count === 1) {
    if (s.earlyBetter) return "Closing it early did better.";
    return s.holdingBetter ? "Holding it would have done better." : "Holding it would have come to the same.";
  }
  const n = (v: number) => (v === 0 ? "none" : String(v));
  const better = `Holding would have done better on ${n(s.holdingBetter)} of them and closing early on ${n(s.earlyBetter)}`;
  return s.same > 0 ? `${better}; on ${s.same} they'd have come to the same.` : `${better}.`;
}
