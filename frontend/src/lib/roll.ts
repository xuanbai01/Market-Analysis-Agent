/**
 * The roll panel's arithmetic (ADR 0010, feature 4, "roll and manage"):
 * what closing a position's legs on its first expiry and opening the same
 * sides at a later one would credit or cost, at mid and at the natural price
 * (close and open at the worse side), the days it adds, and the breakevens
 * after it, counting what the position has taken in and paid so far. The
 * held legs are priced from their own live quotes, the new ones from the
 * roll route's (`/v1/owner/options/{symbol}/roll/{expiry}`). Before fees;
 * nothing here suggests a roll.
 */
import { type Basis, type PricedLeg, type Side, breakevens, premium } from "./options-strategy";
import type { LiveQuote, PositionGroup, PositionLeg, RollQuotes } from "./owner-schemas";
import { costBasis, firstExpiry } from "./positions-math";

const DAY_MS = 86_400_000;
/** The roll route quotes at most this many strikes a read (`owner_roll.MAX_STRIKES`). */
export const MAX_ROLL_STRIKES = 8;

/** A held leg and the strike it would move to. */
export interface RollTarget {
  leg: PositionLeg;
  strike: number;
}

const isOption = (leg: PositionLeg) => leg.kind !== "stock";

/** The legs a roll moves: the option legs on the first expiry. Shares and
 * later legs stay. Or why the holding can't be rolled here. */
export function rollableLegs(group: PositionGroup): { legs: PositionLeg[] } | { why: string } {
  const expiry = firstExpiry(group);
  const legs = group.legs.filter((leg) => isOption(leg) && leg.expiry === expiry && leg.quantity !== 0);
  if (expiry === null || legs.length === 0) return { why: "No option to roll." };
  if (legs.some((leg) => leg.strike === null)) return { why: "A leg's strike isn't known." };
  const strikes = new Set(legs.map((leg) => leg.strike));
  if (strikes.size > MAX_ROLL_STRIKES) {
    return { why: `A roll here takes at most ${MAX_ROLL_STRIKES} strikes; this position has ${strikes.size}.` };
  }
  if (legs.some((leg) => leg.adjusted)) return { why: "An adjusted contract (not 100 plain shares) can't be priced for a roll here." };
  return { legs };
}

const asQuote = (q: LiveQuote | null | undefined) => (q ? { bid: q.bid ?? 0, ask: q.ask ?? 0 } : null);

/** The per-share price of trading ``leg``'s kind at ``side`` (1 buy, −1 sell)
 * from ``quote``; null when there's no price on the basis. */
function price(quote: LiveQuote | null | undefined, side: Side, basis: Basis): number | null {
  const q = asQuote(quote);
  return q === null ? null : premium(q, side, basis);
}

function newQuote(quotes: RollQuotes, leg: PositionLeg, strike: number): LiveQuote | null {
  const row = quotes.quotes.find((r) => r.strike === strike);
  return row ? (leg.kind === "call" ? row.call : row.put) : null;
}

/** The roll's net cash, in dollars: + a credit, − a debit. A long leg is
 * sold and its new one bought; a short one bought back and its new one sold.
 * Null when any leg has no price on ``basis``. */
export function rollNet(targets: RollTarget[], quotes: RollQuotes, basis: Basis): number | null {
  let net = 0;
  for (const { leg, strike } of targets) {
    const long = leg.quantity > 0;
    const close = price(leg.quote, long ? -1 : 1, basis);
    const open = price(newQuote(quotes, leg, strike), long ? 1 : -1, basis);
    if (close === null || open === null) return null;
    // Per contract: a long leg takes in its close and pays its open; a short one the reverse.
    net += leg.quantity * leg.multiplier * (close - open);
  }
  return net;
}

/** Calendar days from the held expiry to the new one. */
export function daysAdded(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** The first expiry after the held one: a roll "out an expiry". */
export function defaultTarget(expiries: readonly string[], held: string): string | null {
  return [...expiries].sort().find((e) => e > held) ?? null;
}

/** Where the position would break even at the new expiry, counting what it
 * has taken in and paid so far and the roll's ``net``. Only for options of
 * one size, all on the expiry rolled: shares or a later leg would need more
 * than a payoff at one expiry. */
export function rollBreakevens(group: PositionGroup, targets: RollTarget[], net: number): number[] | null {
  const rolled = new Set(targets.map((t) => t.leg));
  if (group.legs.some((leg) => !rolled.has(leg))) return null;
  const sizes = new Set(targets.map((t) => Math.abs(t.leg.quantity) * t.leg.multiplier));
  const cost = costBasis(group);
  if (sizes.size !== 1 || cost === null || targets.length === 0) return null;
  const [size] = sizes;
  // Per share of one unit, what's been paid in all (a credit below zero), carried on the first leg.
  const unitCost = (cost - net) / size;
  const priced: PricedLeg[] = targets.map(({ leg, strike }, i) => {
    const side: Side = leg.quantity > 0 ? 1 : -1;
    return { kind: leg.kind as "call" | "put", side, strike, premium: i === 0 ? unitCost * side : 0 };
  });
  return breakevens(priced);
}
