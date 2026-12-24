/**
 * The strategy builder's pre-trade check (ADR 0010, feature 2): what's worth
 * knowing before a strategy is traded, from what the options page already
 * reads. How often the stock's past moves would have left it in profit, and
 * what's scheduled before the expiry: the next report, or a fund's CPI, jobs
 * and FOMC days with the moves the options price for them. Figures and
 * sentences in code; none says what to do.
 */
import type { EarningsBlock, MacroEventMove, MacroMoves } from "./options-schemas";
import { type PricedLeg, payoff } from "./options-strategy";
import { type Sentence, dateLabel } from "./options-text";
import { type PastShare, pastMoveShare } from "./past-moves";
import { earningsSentence } from "./positions-text";

// The macro route's window: its events reach 60 calendar days from the
// quote's New York date, and it prices the first six
// (options_earnings.MAX_EVENT_DAYS, options_macro.MAX_EVENTS).
const MACRO_WINDOW_DAYS = 60;
const MACRO_MAX_EVENTS = 6;
const DAY_MS = 86_400_000;

/** How often past moves over ``sessions`` sessions would have left the
 * strategy's legs in profit at expiry. */
export function pastMovesFor(priced: PricedLeg[], closes: readonly number[], sessions: number, spot: number): PastShare | null {
  return pastMoveShare(closes, sessions, spot, (price) => payoff(priced, price));
}

const newYorkDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** A calendar date ``n`` days on, as YYYY-MM-DD. */
function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export interface MacroBefore {
  /** The events on or before the expiry's day: an 8:30 release and a 2 pm decision both come before its close. */
  events: MacroEventMove[];
  /** How far the events listed reach, when the expiry is later. */
  shortOf: string | null;
}

export function macroBefore(moves: MacroMoves, expiry: string): MacroBefore {
  const events = moves.events.filter((e) => e.day <= expiry);
  const reaches = [addDays(newYorkDate(moves.quoted_at), MACRO_WINDOW_DAYS), moves.calendar_through];
  if (moves.events.length >= MACRO_MAX_EVENTS) reaches.push(moves.events[moves.events.length - 1].day);
  const reach = reaches.sort()[0];
  return { events, shortOf: expiry > reach ? reach : null };
}

/** What the list of events before the expiry leaves unsaid: that there are
 * none, or that the calendar stops short of the expiry. */
export function macroNote({ events, shortOf }: MacroBefore): Sentence | null {
  if (shortOf !== null) {
    return events.length === 0
      ? ["No CPI release, jobs report or FOMC decision through ", { strong: dateLabel(shortOf) }, ", as far as the calendar here reaches; this expiry is later."]
      : ["The calendar here reaches ", { strong: dateLabel(shortOf) }, ", short of this expiry: there may be more."];
  }
  return events.length === 0 ? ["No CPI release, jobs report or FOMC decision before this expiry."] : null;
}

/** The next report: before this expiry with its implied move, or when it comes. */
export function reportSentence(symbol: string, earnings: EarningsBlock, expiry: string): Sentence {
  const before = earningsSentence(symbol, earnings, expiry, "this expiry");
  if (before !== null) return before;
  if (earnings.next_date === null) return [`No report date is known for ${symbol}.`];
  // Out after the close on the expiry's day (or before it, with the first session to trade on it after).
  if (earnings.next_date <= expiry) {
    return [`${symbol} reports on `, { strong: dateLabel(earnings.next_date) }, " after the close, once this expiry's options have expired."];
  }
  return [`${symbol}'s next report, on `, { strong: dateLabel(earnings.next_date) }, ", comes after this expiry."];
}
