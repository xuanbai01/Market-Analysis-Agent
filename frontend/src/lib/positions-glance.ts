/**
 * The positions page at a glance: short labels and totals the cards and the
 * summary draw as figures, chips and badges, so the reader takes in the
 * position before reading a word. The full sentences stay in
 * `positions-text` and sit under each card's details. Nothing here advises.
 */
import type { EarningsBlock } from "./options-schemas";
import { dateLabel, strikeLabel } from "./options-text";
import type { PositionGroup, PositionLeg } from "./owner-schemas";
import { type Scenario, costBasis, greeks, markValue, yearsTo } from "./positions-math";

const MINUS = "−";

function signed(n: number): string {
  const shown = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${n < 0 ? MINUS : "+"}${shown}`;
}

/** "+100 sh", "−1 Jan 15 $175 C", "+2 Jan 15 $640 P adj". */
/** A message as a sentence of its own, as written: trimmed, ending in a full
 *  stop (one added when missing). Empty: "There was no answer." */
export function asSentence(text: string): string {
  const sentence = text.trim();
  if (!sentence.replace(/[.\s]/g, "")) return "There was no answer.";
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

export function legChip(leg: Pick<PositionLeg, "kind" | "quantity" | "expiry" | "strike" | "adjusted">): string {
  if (leg.kind === "stock") return `${signed(leg.quantity)} sh`;
  const expiry = leg.expiry ? dateLabel(leg.expiry) : "?";
  const strike = leg.strike === null ? "?" : strikeLabel(leg.strike);
  return `${signed(leg.quantity)} ${expiry} ${strike} ${leg.kind === "call" ? "C" : "P"}${leg.adjusted ? " adj" : ""}`;
}

/** "expires today", "1 day left", "25 days left". */
export function daysLeftLabel(days: number): string {
  if (days <= 0) return "expires today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}

/** Whole days to an expiry's close from `at`: the card's badge and the
 *  page's row both count with this. */
export function daysLeft(expiry: string, at: Date, legs: PositionLeg[]): number {
  return Math.max(0, Math.floor(yearsTo(expiry, at, legs) * 365));
}

/** Why a holding has no P&L since opened, or null when it has one. */
export function pnlGap(group: PositionGroup): string | null {
  if (costBasis(group) === null) return "no open price";
  if (markValue(group) === null) return "no live mark";
  return null;
}

const isTime = (iso: string | null): iso is string => iso !== null && !Number.isNaN(new Date(iso).getTime());

/** "4s", "5m", "3h": how old a quote is. */
export function ageLabel(updatedAt: string | null, now: Date): string {
  if (!isTime(updatedAt)) return "no time";
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(updatedAt).getTime()) / 1000));
  if (seconds < 90) return `${seconds}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}

/** The oldest quote's age across the legs, and whether a leg has none. */
export function quoteAge(legs: PositionLeg[], now: Date): { label: string; missing: boolean } {
  const times = legs.flatMap((l) => (isTime(l.quote?.updated_at ?? null) ? [l.quote?.updated_at as string] : []));
  const missing = times.length < legs.length;
  if (times.length === 0) return { label: "no quotes", missing };
  const oldest = times.reduce((a, b) => (new Date(a) < new Date(b) ? a : b));
  return { label: `quotes ${ageLabel(oldest, now)} old`, missing };
}

/** What the what-if changed, in a few words: "NVDA +5% · IV −2 pts · in 3 days". */
export function scenarioCaption(symbol: string, scenario: Scenario): string {
  const parts: string[] = [];
  if (scenario.move !== 0) parts.push(`${symbol} ${signed(Math.round(scenario.move * 100))}%`);
  if (scenario.ivShift !== 0) parts.push(`IV ${signed(Math.round(scenario.ivShift * 100))} pts`);
  if (scenario.days !== 0) parts.push(`in ${scenario.days} day${scenario.days === 1 ? "" : "s"}`);
  return parts.length === 0 ? "today, at today's IVs" : parts.join(" · ");
}

/** The next report when the first session that trades on it comes by the
 *  first expiry (the rule `earningsSentence` uses), with the move options
 *  imply for it. */
export function earningsBefore(
  earnings: EarningsBlock | null,
  expiry: string | null,
): { date: string; move: number | null } | null {
  const reacts = earnings?.reaction_date ?? earnings?.next_date;
  if (!earnings?.next_date || !reacts || expiry === null || reacts > expiry) return null;
  return { date: earnings.next_date, move: earnings.implied_move };
}

/** A total across the holdings, and the ones it leaves out for want of a
 *  live figure (one unquoted holding mustn't blank the rest). */
export interface Total {
  value: number | null;
  without: string[];
}

export interface PortfolioTotals {
  value: Total;
  pnl: Total;
  delta: Total;
  theta: Total;
  vega: Total;
}

export function portfolioTotals(groups: PositionGroup[]): PortfolioTotals {
  const sum = (pick: (group: PositionGroup) => number | null): Total => {
    let value = 0;
    const without: string[] = [];
    for (const group of groups) {
      const v = pick(group);
      if (v === null) without.push(group.underlying);
      else value += v;
    }
    return { value: without.length === groups.length ? null : value, without };
  };
  const of = (group: PositionGroup) => greeks(group, group.quote?.mark ?? 0); // the price only scales delta
  const pnl = (group: PositionGroup) => {
    const value = markValue(group);
    const cost = costBasis(group);
    return value === null || cost === null ? null : value - cost;
  };
  return {
    value: sum(markValue),
    pnl: sum(pnl),
    delta: sum((group) => (group.quote?.mark ? of(group).deltaDollars : null)),
    theta: sum((group) => of(group).thetaDay),
    vega: sum((group) => of(group).vegaPoint),
  };
}
