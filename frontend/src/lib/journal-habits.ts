/**
 * Habits the trade journal's positions show: how long losers were held
 * against winners, what came after a loss, how much of the premium winners
 * made and losers gave up, how positions ended, and what fees took by
 * position size. Worked out in the page from the positions closed in full,
 * for whatever the underlying filter leaves; never stored. Facts about past
 * trades, nothing about what to do next.
 */
import { closedInFull } from "./journal-stats";
import type { JournalPosition } from "./owner-schemas";

const mean = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);
const realized = (p: JournalPosition) => p.realized ?? 0; // closedInFull keeps only positions with one

export interface Holding {
  winDays: number | null;
  lossDays: number | null;
  wins: number;
  losses: number;
}

/** The average days held of the winners and of the losers. */
export function holding(positions: JournalPosition[]): Holding {
  const closed = closedInFull(positions).filter((p) => p.days_held !== null);
  const won = closed.filter((p) => realized(p) > 0).map((p) => p.days_held ?? 0);
  const lost = closed.filter((p) => realized(p) < 0).map((p) => p.days_held ?? 0);
  return { winDays: mean(won), lossDays: mean(lost), wins: won.length, losses: lost.length };
}

export interface AfterSide {
  count: number;
  /** The premium paid or taken in to open, as a size; null when none is known. */
  averageSize: number | null;
  winRate: number;
  averagePnl: number;
}

const time = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

/** Each position read by how the last position closed before it opened
 * ended: after a loss, or after a win. One opened before any close, or
 * after one closed at exactly nothing, counts in neither. */
export function afterResults(positions: JournalPosition[]): { afterLoss: AfterSide | null; afterWin: AfterSide | null } {
  const closed = closedInFull(positions);
  const afterLoss: JournalPosition[] = [];
  const afterWin: JournalPosition[] = [];
  for (const p of closed) {
    const opened = time(p.opened_at);
    if (Number.isNaN(opened)) continue;
    let prior: JournalPosition | null = null;
    for (const q of closed) {
      const shut = time(q.closed_at);
      if (q !== p && shut < opened && (prior === null || shut > time(prior.closed_at))) prior = q;
    }
    if (prior === null || realized(prior) === 0) continue;
    (realized(prior) < 0 ? afterLoss : afterWin).push(p);
  }
  const side = (group: JournalPosition[]): AfterSide | null => {
    if (group.length === 0) return null;
    const sizes = group.filter((p) => p.open_cash !== null).map((p) => Math.abs(p.open_cash ?? 0));
    return {
      count: group.length,
      averageSize: mean(sizes),
      winRate: group.filter((p) => realized(p) > 0).length / group.length,
      averagePnl: group.reduce((sum, p) => sum + realized(p), 0) / group.length,
    };
  };
  return { afterLoss: side(afterLoss), afterWin: side(afterWin) };
}

/** What winners made and losers gave up, as a share of the premium: what a
 * debit position cost, or what a credit position took in. Negative for losers. */
export interface Shares {
  winners: number | null;
  losers: number | null;
}

export function premiumShare(positions: JournalPosition[]): { debit: Shares | null; credit: Shares | null } {
  const closed = closedInFull(positions).filter((p) => p.open_cash !== null && p.open_cash !== 0);
  const shares = (group: JournalPosition[]): Shares | null => {
    if (group.length === 0) return null;
    const share = (p: JournalPosition) => realized(p) / Math.abs(p.open_cash ?? 1);
    return {
      winners: mean(group.filter((p) => realized(p) > 0).map(share)),
      losers: mean(group.filter((p) => realized(p) < 0).map(share)),
    };
  };
  return {
    debit: shares(closed.filter((p) => (p.open_cash ?? 0) < 0)),
    credit: shares(closed.filter((p) => (p.open_cash ?? 0) > 0)),
  };
}

export interface Ending {
  ending: "closed" | "expired" | "assigned" | "exercised" | "mixed";
  count: number;
  total: number;
  wins: number;
}

const ENDINGS: Ending["ending"][] = ["closed", "expired", "assigned", "exercised", "mixed"];

/** How the positions ended, each ending's count, total and wins; closed early first. */
export function exits(positions: JournalPosition[]): Ending[] {
  const closed = closedInFull(positions);
  return ENDINGS.map((ending) => {
    const group = closed.filter((p) => (p.ended_by ?? "closed") === ending);
    return {
      ending,
      count: group.length,
      total: Math.round(group.reduce((sum, p) => sum + realized(p), 0) * 100) / 100,
      wins: group.filter((p) => realized(p) > 0).length,
    };
  }).filter((e) => e.count > 0);
}

export interface SizeBand {
  band: string;
  count: number;
  /** The band's fees over its premium. */
  feeShare: number;
}

const BANDS: { band: string; below: number }[] = [
  { band: "under $500", below: 500 },
  { band: "$500–$2,000", below: 2000 },
  { band: "$2,000–$10,000", below: 10000 },
  { band: "over $10,000", below: Number.POSITIVE_INFINITY },
];

/** Fees as a share of the premium, by the size of the position; smallest first. */
export function feesBySize(positions: JournalPosition[]): SizeBand[] {
  const closed = closedInFull(positions).filter((p) => p.open_cash !== null && p.open_cash !== 0);
  const bands = BANDS.map(({ band }) => ({ band, count: 0, fees: 0, premium: 0 }));
  for (const p of closed) {
    const size = Math.abs(p.open_cash ?? 0);
    const sum = bands[BANDS.findIndex((b) => size < b.below)];
    sum.count += 1;
    sum.fees += p.fees;
    sum.premium += size;
  }
  return bands.filter((b) => b.count > 0).map((b) => ({ band: b.band, count: b.count, feeShare: b.fees / b.premium }));
}
