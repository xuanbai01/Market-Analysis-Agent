import { describe, expect, it } from "vitest";

import { afterResults, exits, feesBySize, holding, premiumShare } from "./journal-habits";
import type { JournalPosition } from "./owner-schemas";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const position = (
  id: string, realized: number | null, opened: string, closed: string, over: Partial<JournalPosition> = {},
): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [],
  opened_at: `${opened}T15:00:00+00:00`, opened_on: opened, closed_at: `${closed}T19:00:00+00:00`, closed_on: closed,
  days_held: 1, status: "closed", ended_by: "closed", origin: null, origin_position: null, open_cash: -500, close_cash: null,
  fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

// In the order they opened: won, lost, lost, won, won (a credit), lost (a credit, assigned).
const HISTORY = [
  position("A", 200, "2026-03-02", "2026-03-03", { open_cash: -400, days_held: 1, fees: 2 }),
  position("B", -300, "2026-03-04", "2026-03-08", { open_cash: -600, days_held: 4, fees: 3, ended_by: "expired" }),
  position("C", -100, "2026-03-09", "2026-03-11", { open_cash: -1000, days_held: 2, fees: 4 }),
  position("D", 500, "2026-03-12", "2026-03-13", { open_cash: -2500, days_held: 1, fees: 5 }),
  position("E", 150, "2026-03-16", "2026-03-16", { open_cash: 300, days_held: 0, fees: 2 }),
  position("F", -450, "2026-03-18", "2026-03-21", { open_cash: 200, days_held: 3, fees: 1, ended_by: "assigned" }),
  position("open", null, "2026-03-20", "2026-03-20", { status: "open", closed_at: null, closed_on: null, days_held: null }),
];

describe("holding", () => {
  it("averages the days held of winners and of losers", () => {
    const h = holding(HISTORY);
    expect(h.winDays).toBeCloseTo(2 / 3, 6); // A 1, D 1, E 0
    expect(h.lossDays).toBeCloseTo(3, 6); // B 4, C 2, F 3
    expect([h.wins, h.losses]).toEqual([3, 3]);
  });

  it("has no average for a side with no positions", () => {
    expect(holding([HISTORY[0]]).lossDays).toBeNull();
  });
});

describe("afterResults", () => {
  it("reads each position by how the last one closed before it opened", () => {
    const { afterLoss, afterWin } = afterResults(HISTORY);
    // After a loss: C (B lost) and D (C lost). After a win: B (A), E (D), F (E). A had none before it.
    expect(afterLoss).toEqual({ count: 2, averageSize: 1750, winRate: 0.5, averagePnl: 200 });
    expect(afterWin?.count).toBe(3);
    expect(afterWin?.averageSize).toBeCloseTo((600 + 300 + 200) / 3, 6);
    expect(afterWin?.winRate).toBeCloseTo(1 / 3, 6);
    expect(afterWin?.averagePnl).toBeCloseTo(-200, 6);
  });

  it("ignores a position closed after the next one opened", () => {
    // B opens while A is still open: A's result can't have been known.
    const overlap = [position("A", -200, "2026-03-02", "2026-03-10"), position("B", 100, "2026-03-05", "2026-03-06")];
    const { afterLoss, afterWin } = afterResults(overlap);
    expect(afterLoss).toBeNull();
    expect(afterWin).toBeNull();
  });
});

describe("premiumShare", () => {
  it("measures debit positions against what they cost, credit ones against what they took in", () => {
    const { debit, credit } = premiumShare(HISTORY);
    expect(debit?.winners).toBeCloseTo((0.5 + 0.2) / 2, 6); // A +200/400, D +500/2,500
    expect(debit?.losers).toBeCloseTo((-0.5 - 0.1) / 2, 6); // B −300/600, C −100/1,000
    expect(credit?.winners).toBeCloseTo(0.5, 6); // E kept 150 of 300
    expect(credit?.losers).toBeCloseTo(-2.25, 6); // F lost 450 on 200 taken in
  });

  it("has nothing for a kind with no positions", () => {
    expect(premiumShare([HISTORY[0], HISTORY[1]]).credit).toBeNull();
  });
});

describe("exits", () => {
  it("counts and adds up how the positions ended, closed early first", () => {
    expect(exits(HISTORY)).toEqual([
      { ending: "closed", count: 4, total: 750, wins: 3 },
      { ending: "expired", count: 1, total: -300, wins: 0 },
      { ending: "assigned", count: 1, total: -450, wins: 0 },
    ]);
  });
});

describe("feesBySize", () => {
  it("sets the fees against the premium in each size band, smallest first", () => {
    const bands = feesBySize(HISTORY);
    expect(bands.map((b) => [b.band, b.count])).toEqual([["under $500", 3], ["$500–$2,000", 2], ["$2,000–$10,000", 1]]);
    expect(bands.map((b) => b.feeShare)).toEqual([5 / 900, 7 / 1600, 5 / 2500].map((v) => expect.closeTo(v, 9)));
  });

  it("leaves out positions whose opening cash isn't known", () => {
    expect(feesBySize([position("x", 10, "2026-03-02", "2026-03-03", { open_cash: null })])).toEqual([]);
  });
});
