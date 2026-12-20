/**
 * Figures the trade journal's positions show beyond their total: the
 * scorecard. Worked out in the page from the positions the server sends,
 * for whatever the underlying filter leaves, and never stored. Only
 * positions closed in full with a computed P&L count, so a partly closed
 * position's split fees and months (which need the server) don't come in.
 * Facts about past trades, nothing about what to do next.
 */
import type { JournalPosition } from "./owner-schemas";

const closeKey = (p: JournalPosition) => p.closed_at ?? p.closed_on ?? "";

/** Positions closed in full with a computed P&L, oldest close first. */
export function closedInFull(positions: JournalPosition[]): JournalPosition[] {
  return positions
    .filter((p) => p.status === "closed" && p.realized !== null)
    .sort((a, b) => closeKey(a).localeCompare(closeKey(b)) || (a.opened_at ?? "").localeCompare(b.opened_at ?? ""));
}

/** The trading day a position closed on. */
export const closeDay = (p: JournalPosition) => p.closed_on ?? closeKey(p).slice(0, 10);

export interface Extreme {
  value: number;
  position: JournalPosition;
}

/** The deepest fall of the running total from a high: ``from`` is the day of
 * the high (null when it's the start, before any position closed), ``to``
 * the day of the low. */
export interface Drawdown {
  amount: number;
  from: string | null;
  to: string | null;
}

export interface Scorecard {
  /** Positions closed in full with a computed P&L. */
  count: number;
  wins: number;
  losses: number;
  /** Closed at exactly nothing: neither a win nor a loss. */
  even: number;
  averageWin: number | null;
  /** As a size: a positive amount. */
  averageLoss: number | null;
  /** The share of winners at which these average sizes break even:
   * averageLoss / (averageWin + averageLoss). */
  breakevenWinRate: number | null;
  /** Wins over the positions that won or lost, so it compares with the break-even rate. */
  winRate: number;
  /** The average realized P&L per position. */
  perTrade: number;
  /** Gross wins over gross losses; null with no loss to divide by. */
  profitFactor: number | null;
  largestWin: Extreme | null;
  largestLoss: Extreme | null;
  longestLosingStreak: number;
  drawdown: Drawdown;
}

const mean = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

function deepestFall(closed: JournalPosition[]): Drawdown {
  let total = 0;
  let peak = 0;
  let peakDay: string | null = null;
  let worst: Drawdown = { amount: 0, from: null, to: null };
  for (const p of closed) {
    total += p.realized ?? 0;
    if (total > peak) {
      peak = total;
      peakDay = closeDay(p);
    } else if (peak - total > worst.amount + 1e-9) {
      worst = { amount: Math.round((peak - total) * 100) / 100, from: peakDay, to: closeDay(p) };
    }
  }
  return worst;
}

function longestLosingRun(closed: JournalPosition[]): number {
  let run = 0;
  let longest = 0;
  for (const p of closed) {
    run = (p.realized ?? 0) < 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** The scorecard of the positions closed in full; null before one has. */
export function scorecard(positions: JournalPosition[]): Scorecard | null {
  const closed = closedInFull(positions);
  if (closed.length === 0) return null;
  const values = closed.map((p) => p.realized ?? 0);
  const won = values.filter((v) => v > 0);
  const lost = values.filter((v) => v < 0).map((v) => -v);
  const averageWin = mean(won);
  const averageLoss = mean(lost);
  const grossWin = won.reduce((a, b) => a + b, 0);
  const grossLoss = lost.reduce((a, b) => a + b, 0);
  const byValue = closed.map((p, i) => ({ value: values[i], position: p }));
  const best = byValue.reduce((a, b) => (b.value > a.value ? b : a));
  const worst = byValue.reduce((a, b) => (b.value < a.value ? b : a));
  return {
    count: closed.length,
    wins: won.length,
    losses: lost.length,
    even: closed.length - won.length - lost.length,
    averageWin,
    averageLoss,
    breakevenWinRate: averageWin !== null && averageLoss !== null ? averageLoss / (averageWin + averageLoss) : null,
    winRate: won.length + lost.length === 0 ? 0 : won.length / (won.length + lost.length),
    perTrade: values.reduce((a, b) => a + b, 0) / closed.length,
    profitFactor: lost.length === 0 ? null : grossWin / grossLoss,
    largestWin: best.value > 0 ? best : null,
    largestLoss: worst.value < 0 ? worst : null,
    longestLosingStreak: longestLosingRun(closed),
    drawdown: deepestFall(closed),
  };
}
