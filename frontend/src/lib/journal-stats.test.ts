import { describe, expect, it } from "vitest";

import { closedInFull, scorecard } from "./journal-stats";
import type { JournalPosition } from "./owner-schemas";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const position = (id: string, realized: number | null, closed: string | null, over: Partial<JournalPosition> = {}): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [], opened_at: "2026-03-01T15:00:00+00:00",
  closed_at: closed ? `${closed}T16:00:00+00:00` : null, opened_on: "2026-03-01", closed_on: closed, days_held: closed ? 2 : null,
  status: closed ? "closed" : "open", ended_by: closed ? "closed" : null, origin: null, origin_position: null, open_cash: -300,
  close_cash: null, fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

// Won, lost, lost, won, lost, lost, lost, even, won; listed out of order, with
// positions the scorecard leaves out (open, partly closed, no computed P&L).
const HISTORY = [
  position("p4", 500, "2026-03-09"),
  position("p1", 300, "2026-03-02"),
  position("p3", -150, "2026-03-05"),
  position("p2", -100, "2026-03-03"),
  position("p6", -200, "2026-03-11"),
  position("p5", -50, "2026-03-10"),
  position("p7", -80, "2026-03-12"),
  position("p8", 0, "2026-03-13"),
  position("p9", 100, "2026-03-16"),
  position("open", null, null),
  position("partly", 75, null, { status: "partly_closed" }),
  position("unpriced", null, "2026-03-17"),
];

describe("closedInFull", () => {
  it("keeps the positions closed in full with a P&L, oldest close first", () => {
    expect(closedInFull(HISTORY).map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });
});

describe("scorecard", () => {
  const card = scorecard(HISTORY);

  it("counts the positions closed in full, by how they came out", () => {
    expect(card && [card.count, card.wins, card.losses, card.even]).toEqual([9, 3, 5, 1]);
  });

  it("sets the average win against the average loss, and the win rate those sizes need to break even", () => {
    expect(card?.averageWin).toBeCloseTo(300, 6); // (500 + 300 + 100) / 3
    expect(card?.averageLoss).toBeCloseTo(116, 6); // (150 + 100 + 200 + 50 + 80) / 5, as a size
    // Winning p of the time breaks even when p × 300 = (1 − p) × 116.
    expect(card?.breakevenWinRate).toBeCloseTo(116 / 416, 6);
    expect(card?.winRate).toBeCloseTo(3 / 8, 6); // of the positions that won or lost
  });

  it("gives the average per position and the profit factor", () => {
    expect(card?.perTrade).toBeCloseTo((900 - 580) / 9, 6);
    expect(card?.profitFactor).toBeCloseTo(900 / 580, 6);
  });

  it("names the largest win and loss", () => {
    expect(card?.largestWin && [card.largestWin.value, card.largestWin.position.id]).toEqual([500, "p4"]);
    expect(card?.largestLoss && [card.largestLoss.value, card.largestLoss.position.id]).toEqual([-200, "p6"]);
  });

  it("counts the longest run of losses, which a position closed at nothing ends", () => {
    expect(card?.longestLosingStreak).toBe(3); // p5, p6, p7
  });

  it("finds the deepest fall of the running total from a high, and when", () => {
    // Running total: 300, 200, 50, 550, 500, 300, 220, 220, 320. The fall from
    // 550 (p4, Mar 9) to 220 (p7, Mar 12) is deeper than the one from 300 to 50.
    expect(card?.drawdown).toEqual({ amount: 330, from: "2026-03-09", to: "2026-03-12" });
  });

  it("measures a fall from the start when the first positions lose", () => {
    const fall = scorecard([position("a", -100, "2026-03-02"), position("b", 40, "2026-03-03"), position("c", -90, "2026-03-04")]);
    expect(fall?.drawdown).toEqual({ amount: 150, from: null, to: "2026-03-04" }); // 0 → −100 → −60 → −150
  });

  it("leaves out what needs a loss when nothing lost, and what needs a win when nothing won", () => {
    const allWins = scorecard([position("a", 100, "2026-03-02"), position("b", 50, "2026-03-03")]);
    expect(allWins && [allWins.averageLoss, allWins.breakevenWinRate, allWins.profitFactor, allWins.largestLoss]).toEqual([null, null, null, null]);
    expect(allWins?.drawdown).toEqual({ amount: 0, from: null, to: null });
    expect(allWins?.longestLosingStreak).toBe(0);
    const allLosses = scorecard([position("a", -100, "2026-03-02"), position("b", -50, "2026-03-03")]);
    expect(allLosses && [allLosses.averageWin, allLosses.breakevenWinRate, allLosses.largestWin]).toEqual([null, null, null]);
    expect(allLosses?.profitFactor).toBe(0);
    expect(allLosses?.winRate).toBe(0);
  });

  it("has nothing to score before a position closes in full", () => {
    expect(scorecard([position("open", null, null), position("partly", 75, null, { status: "partly_closed" })])).toBeNull();
  });
});
