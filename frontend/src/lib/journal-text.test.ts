import { describe, expect, it } from "vitest";

import type { Group } from "./journal-groups";
import type { Scorecard } from "./journal-stats";
import {
  afterSentence,
  averageHeld,
  drawdownLabel,
  edgeSentence,
  endingLabel,
  exitsSentence,
  feesSentence,
  groupsSentence,
  heldLabel,
  holdingSentence,
  lossSplit,
  monthLabel,
  nothingClosed,
  positionName,
  premiumSentences,
  profitFactorLabel,
  streakLabel,
  summaryTiles,
} from "./journal-text";
import type { JournalPosition, TradeJournal } from "./owner-schemas";

const base: JournalPosition = {
  id: "order-1", account: 1, underlying: "NVDA", structure: "short put", legs: [], opened_at: "2026-11-01T15:00:00+00:00",
  closed_at: null, days_held: null, status: "open", ended_by: null, origin: null, origin_position: null, open_cash: 300,
  close_cash: null, fees: 1.1, realized: null, rolled_from: null, rolled_to: null, note: null, transactions: [1],
  opened_on: "2026-11-01", closed_on: null,
};

describe("journal words", () => {
  it("says how a position stands or ended", () => {
    expect(endingLabel(base)).toBe("open");
    expect(endingLabel({ ...base, status: "partly_closed", ended_by: "closed" })).toBe("partly closed");
    expect(endingLabel({ ...base, status: "closed", ended_by: "expired" })).toBe("expired");
    expect(endingLabel({ ...base, status: "closed", ended_by: "assigned" })).toBe("assigned");
    expect(endingLabel({ ...base, status: "closed", ended_by: "mixed" })).toBe("closed in parts");
  });

  it("counts the days held", () => {
    expect(heldLabel(null)).toBe("—");
    expect(heldLabel(0)).toBe("same day");
    expect(heldLabel(1)).toBe("1 day");
    expect(heldLabel(20)).toBe("20 days");
  });

  it("names a position by what and when", () => {
    expect(positionName(base)).toBe("the short put opened Nov 1");
    // The trading day, not the UTC clock: 7:30 pm New York on Oct 31 is Nov 1 in UTC.
    expect(positionName({ ...base, opened_at: "2026-11-01T00:30:00+00:00", opened_on: "2026-10-31" })).toBe("the short put opened Oct 31");
  });

  it("labels a month", () => {
    expect(monthLabel("2026-11")).toBe("Nov 2026");
  });

  it("averages the days held to a tenth", () => {
    expect(averageHeld(2.4)).toBe("2.4 days");
    expect(averageHeld(1)).toBe("1 day");
    expect(averageHeld(12)).toBe("12 days");
    expect(averageHeld(0)).toBe("same day");
    expect(averageHeld(0.04)).toBe("same day");
  });
});

const totals = (over: Partial<TradeJournal["totals"]>): TradeJournal["totals"] => ({
  realized: 0, closed: 0, profitable: 0, partly: 0, unpriced: 0, average_days: null, fees: 0, ...over,
});

describe("summary tiles", () => {
  it("reads the closed positions as figures, the fees as a share of what they made", () => {
    const tiles = summaryTiles(totals({ realized: 1234.5, closed: 12, profitable: 8, average_days: 9.4, fees: 165.5 }), { lost: 4, even: 0 });
    expect(tiles?.realized).toEqual({ value: "+$1,235", sign: "gain", sub: "12 positions closed" });
    expect(tiles?.winRate).toEqual({ value: "67%", won: 8, lost: 4, even: 0, sub: "8 at a profit, 4 at a loss" });
    // $1,400 before fees: 12% of it went to fees, 88% was kept.
    expect(tiles?.fees.value).toBe("$166");
    expect(tiles?.fees.sub).toBe("12% of the $1,400 made before fees");
    expect(tiles?.fees.kept).toBeCloseTo(1234.5 / 1400, 6);
    expect(tiles?.held).toEqual({ value: "9.4 days", sub: "on average, opened to closed" });
    expect(tiles?.note).toBeNull();
  });

  it("names a position closed at exactly nothing apart from the losses", () => {
    const tiles = summaryTiles(totals({ realized: 90, closed: 4, profitable: 2, average_days: 3, fees: 10 }), { lost: 1, even: 1 });
    expect(tiles?.winRate).toEqual({ value: "50%", won: 2, lost: 1, even: 1, sub: "2 at a profit, 1 at a loss, 1 even" });
  });

  it("says when fees turned a gain into a loss, or came on top of one, and draws no share", () => {
    const turned = summaryTiles(totals({ realized: -40, closed: 3, profitable: 1, average_days: 2, fees: 100 }), { lost: 2, even: 0 });
    expect(turned?.realized.sign).toBe("loss");
    expect(turned?.realized.value).toBe("−$40");
    expect(turned?.fees.sub).toBe("more than the $60 made before fees");
    expect(turned?.fees.kept).toBeNull();
    const onTop = summaryTiles(totals({ realized: -540, closed: 3, profitable: 0, average_days: 2, fees: 40 }), { lost: 3, even: 0 });
    expect(onTop?.fees.sub).toBe("on top of a $500 loss before fees"); // the loss in words, not a minus
    expect(onTop?.fees.kept).toBeNull();
    // Even before fees: no "$0 loss" (#153's AI review).
    const even = summaryTiles(totals({ realized: -40, closed: 1, profitable: 0, average_days: 2, fees: 40 }), { lost: 1, even: 0 });
    expect(even?.fees.sub).toBe("on top of breaking even before fees");
    const none = summaryTiles(totals({ realized: 75, closed: 1, profitable: 1, average_days: 2, fees: 0 }), { lost: 0, even: 0 });
    expect(none?.fees).toEqual({ value: "$0", sub: "none on what closed", kept: null });
    const rebate = summaryTiles(totals({ realized: 20, closed: 1, profitable: 1, average_days: 1, fees: -2 }), { lost: 0, even: 0 });
    expect(rebate?.fees).toEqual({ value: "−$2", sub: "a net rebate on what closed", kept: null });
  });

  it("shows fees under a dollar to the cent, not as $0", () => {
    const small = summaryTiles(totals({ realized: 40, closed: 1, profitable: 1, average_days: 1, fees: 0.3 }), { lost: 0, even: 0 });
    expect(small?.fees.value).toBe("$0.30");
    expect(small?.fees.sub).toBe("1% of the $40 made before fees");
    const smallRebate = summaryTiles(totals({ realized: 40, closed: 1, profitable: 1, average_days: 1, fees: -0.3 }), { lost: 0, even: 0 });
    expect(smallRebate?.fees).toEqual({ value: "−$0.30", sub: "a net rebate on what closed", kept: null });
    const dollar = summaryTiles(totals({ realized: 40, closed: 1, profitable: 1, average_days: 1, fees: 1.4 }), { lost: 0, even: 0 });
    expect(dollar?.fees.value).toBe("$1");
  });

  it("says the realized figure holds partly closed positions", () => {
    const both = summaryTiles(totals({ realized: 300, closed: 2, profitable: 2, partly: 1, average_days: 4, fees: 6 }), { lost: 0, even: 0 });
    expect(both?.realized.sub).toBe("2 closed, 1 partly closed");
    const partlyOnly = summaryTiles(totals({ realized: 150, partly: 1, fees: 2 }), { lost: 0, even: 0 });
    expect(partlyOnly?.realized.sub).toBe("from 1 partly closed position");
    expect(partlyOnly?.winRate).toBeNull(); // nothing closed in full to count
    expect(partlyOnly?.held).toBeNull();
  });

  it("counts apart what closed without a computed P&L", () => {
    const tiles = summaryTiles(totals({ realized: 200, closed: 1, profitable: 1, unpriced: 2, average_days: 3, fees: 1 }), { lost: 0, even: 0 });
    expect(tiles?.note).toBe("2 more closed without a computed P&L.");
  });

  it("has no tiles when nothing closed, and says why", () => {
    expect(summaryTiles(totals({}), { lost: 0, even: 0 })).toBeNull();
    expect(nothingClosed(totals({}))).toBe("Nothing closed yet.");
    expect(nothingClosed(totals({ unpriced: 1 }))).toBe("1 position closed without a computed P&L.");
  });

  it("splits the closed positions by the sign of their P&L", () => {
    const closed = (realized: number | null, status: JournalPosition["status"] = "closed") => ({ ...base, status, realized });
    expect(lossSplit([closed(10), closed(-5), closed(0), closed(-1), closed(null), closed(-9, "partly_closed"), closed(null, "open")])).toEqual({
      lost: 2,
      even: 1,
    });
  });
});

const card = (over: Partial<Scorecard>): Scorecard => ({
  count: 10, wins: 4, losses: 6, even: 0, averageWin: 300, averageLoss: 116, breakevenWinRate: 116 / 416, winRate: 0.4,
  perTrade: 50.4, profitFactor: 1.72, largestWin: null, largestLoss: null, longestLosingStreak: 3,
  drawdown: { amount: 330, from: "2026-03-09", to: "2026-03-12" }, ...over,
});

describe("scorecard words", () => {
  it("sets the average sizes against the win rate they need, and the one achieved", () => {
    expect(edgeSentence(card({}))).toBe(
      "Your winning positions made $300 on average and your losing ones lost $116, so those sizes break even winning 28% of the time. You won 40%, 12 points above it.",
    );
    expect(edgeSentence(card({ winRate: 0.2 }))).toMatch(/You won 20%, 8 points below it\.$/);
    expect(edgeSentence(card({ winRate: 0.28 }))).toMatch(/You won 28%, right at it\.$/);
  });

  it("says the win rate is of the positions that won or lost when some came out even", () => {
    expect(edgeSentence(card({ even: 2 }))).toMatch(/You won 40% of the 10 that won or lost, 12 points above it\.$/);
  });

  it("says when nothing lost, or nothing won", () => {
    expect(edgeSentence(card({ count: 3, wins: 3, losses: 0, averageLoss: null, breakevenWinRate: null, winRate: 1 }))).toBe(
      "None of the 3 positions closed at a loss.",
    );
    expect(edgeSentence(card({ count: 1, wins: 0, losses: 1, averageWin: null, breakevenWinRate: null, winRate: 0 }))).toBe(
      "None of the 1 position closed at a profit.",
    );
    expect(edgeSentence(card({ count: 2, wins: 0, losses: 0, even: 2, averageWin: null, averageLoss: null, breakevenWinRate: null, winRate: 0 }))).toBe(
      "All 2 positions closed at exactly nothing.",
    );
  });

  it("labels the profit factor, the losing run and the deepest fall", () => {
    expect(profitFactorLabel(1.7234)).toBe("1.72");
    expect(profitFactorLabel(null)).toBe("no losses");
    expect(streakLabel(3)).toBe("3 in a row");
    expect(streakLabel(1)).toBe("1");
    expect(streakLabel(0)).toBe("none");
    expect(drawdownLabel({ amount: 330, from: "2026-03-09", to: "2026-03-12" })).toEqual({ value: "$330", sub: "from a high on Mar 9 to Mar 12" });
    expect(drawdownLabel({ amount: 150, from: null, to: "2026-03-04" })).toEqual({ value: "$150", sub: "from the start to Mar 4" });
    expect(drawdownLabel({ amount: 0, from: null, to: null })).toEqual({ value: "none", sub: "the running total never fell from a high" });
  });
});

const group = (label: string, count: number, total: number, wins: number): Group => ({
  label, count, wins, winRate: wins / count, total, average: total / count, small: count < 5,
});

describe("what works words", () => {
  it("names the groups that made the most and the least, from those big enough to read", () => {
    const groups = [group("long call", 8, 1200, 5), group("long put", 3, 900, 3), group("debit vertical", 6, -450, 2)];
    expect(groupsSentence(groups)).toBe(
      "Made the most: long call, +$1,200 over 8 positions (63% won). Made the least: debit vertical, −$450 over 6 positions (33% won).",
    );
  });

  it("says when only one group, or none, is big enough", () => {
    expect(groupsSentence([group("long call", 7, 300, 4), group("long put", 2, -50, 0)])).toBe(
      "Only long call has 5 positions or more: +$300 over 7 (57% won).",
    );
    expect(groupsSentence([group("long call", 2, 300, 1)])).toBe("No group has 5 positions yet, so one position moves each of these.");
  });

  it("says when the groups big enough to read all made the same (#157's review)", () => {
    expect(groupsSentence([group("long call", 6, 500, 4), group("long put", 5, 500, 3)])).toBe("The 2 groups with 5 positions or more each made +$500.");
  });
});

describe("habit words", () => {
  it("compares how long losers and winners were held", () => {
    expect(holdingSentence({ winDays: 0.7, lossDays: 3, wins: 3, losses: 3 })).toBe("Losers were held longer than winners: 3 days on average, against 0.7 days.");
    expect(holdingSentence({ winDays: 5, lossDays: 1, wins: 2, losses: 2 })).toBe("Losers were held shorter than winners: 1 day on average, against 5 days.");
    expect(holdingSentence({ winDays: 2, lossDays: 2.04, wins: 2, losses: 2 })).toBe("Losers and winners were held about as long: 2 days on average.");
    expect(holdingSentence({ winDays: 2, lossDays: null, wins: 2, losses: 0 })).toBe("No losing positions to compare.");
    expect(holdingSentence({ winDays: null, lossDays: 2, wins: 0, losses: 2 })).toBe("No winning positions to compare.");
  });

  it("sets what came after a loss against what came after a win", () => {
    const after = { afterLoss: { count: 2, averageSize: 1750, winRate: 0.5, averagePnl: 200 }, afterWin: { count: 3, averageSize: 366.7, winRate: 1 / 3, averagePnl: -200 } };
    expect(afterSentence(after)).toBe(
      "After a loss, the next position's premium averaged $1,750 and it won 50% of the time (2 positions); after a win, $367 and 33% (3).",
    );
    expect(afterSentence({ ...after, afterLoss: null })).toBe("No position opened after a loss yet.");
    expect(afterSentence({ ...after, afterWin: null })).toBe("No position opened after a win yet.");
  });

  it("gives what winners made and losers gave up, as a share of the premium", () => {
    expect(premiumSentences({ debit: { winners: 0.35, losers: -0.3 }, credit: { winners: 0.5, losers: -2.25 } })).toEqual([
      "Debit positions that won made 35% of what they cost, on average; those that lost gave up 30%.",
      "Credit positions that won kept 50% of what they took in; those that lost gave back 225% of it.",
    ]);
    expect(premiumSentences({ debit: { winners: 0.2, losers: null }, credit: null })).toEqual(["Debit positions that won made 20% of what they cost, on average; none lost."]);
    expect(premiumSentences({ debit: { winners: null, losers: -0.4 }, credit: null })).toEqual(["None of the debit positions won; those that lost gave up 40% of what they cost, on average."]);
  });

  it("says how the positions ended", () => {
    expect(
      exitsSentence([
        { ending: "closed", count: 4, total: 750, wins: 3 },
        { ending: "expired", count: 1, total: -300, wins: 0 },
        { ending: "assigned", count: 1, total: -450, wins: 0 },
      ]),
    ).toBe("4 of 6 positions were closed before expiry (+$750), 1 expired (−$300) and 1 was assigned (−$450).");
    expect(exitsSentence([{ ending: "closed", count: 2, total: 50, wins: 1 }])).toBe("All 2 positions were closed before expiry (+$50).");
  });

  it("sets the fees against the premium on the smallest and largest positions", () => {
    expect(
      feesSentence([
        { band: "under $500", count: 3, feeShare: 5 / 900 },
        { band: "$500–$2,000", count: 2, feeShare: 7 / 1600 },
        { band: "$2,000–$10,000", count: 1, feeShare: 5 / 2500 },
      ]),
    ).toBe("Fees were 0.6% of the premium on positions under $500, against 0.2% on positions of $2,000–$10,000.");
    expect(feesSentence([{ band: "under $500", count: 3, feeShare: 0.0123 }])).toBe("Fees were 1.2% of the premium; every position was under $500 in size.");
    expect(feesSentence([])).toBeNull();
  });

  it("names a size band in words whether it's a bound or a range (#158's review)", () => {
    expect(feesSentence([{ band: "$2,000–$10,000", count: 2, feeShare: 0.005 }])).toBe(
      "Fees were 0.5% of the premium; every position was $2,000–$10,000 in size.",
    );
    expect(
      feesSentence([
        { band: "$500–$2,000", count: 2, feeShare: 0.006 },
        { band: "over $10,000", count: 1, feeShare: 0.001 },
      ]),
    ).toBe("Fees were 0.6% of the premium on positions of $500–$2,000, against 0.1% on positions over $10,000.");
  });
});
