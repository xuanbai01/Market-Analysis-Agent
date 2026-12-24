/**
 * How often the stock's past moves would have left a position in profit at
 * its expiry: each window of ``sessions`` closes in the history, its move
 * applied to today's price. Past moves, not a forecast. One definition for
 * the positions page's odds and the strategy builder's pre-trade check.
 */

export const SESSIONS_A_YEAR = 252;
/** Fewer past windows than this says nothing. */
export const MIN_WINDOWS = 20;

export interface PastShare {
  share: number;
  windows: number;
  /** The span the closes cover: less than asked for a stock listed lately. */
  years: number;
}

/** Over the closes given (oldest first), the share of ``sessions``-session
 * moves after which ``pnl`` at today's ``spot`` moved by them is above zero.
 * Null with too few windows or a price ``pnl`` can't value. */
export function pastMoveShare(
  closes: readonly number[],
  sessions: number,
  spot: number,
  pnl: (price: number) => number | null,
): PastShare | null {
  if (sessions < 1) return null;
  let wins = 0;
  let windows = 0;
  for (let i = 0; i + sessions < closes.length; i++) {
    const [start, end] = [closes[i], closes[i + sessions]];
    if (!(start > 0) || !(end > 0)) continue; // a close that isn't a price
    const value = pnl(spot * (end / start));
    if (value === null) return null;
    windows++;
    if (value > 0) wins++;
  }
  return windows < MIN_WINDOWS ? null : { share: wins / windows, windows, years: (closes.length - 1) / SESSIONS_A_YEAR };
}
