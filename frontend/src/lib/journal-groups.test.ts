import { describe, expect, it } from "vitest";

import { availableDimensions, dteAtOpen, groupPositions, openedSession } from "./journal-groups";
import type { JournalLeg, JournalPosition } from "./owner-schemas";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const call = (expiry: string): JournalLeg => ({ symbol: `NVDA  ${expiry.slice(2).replace(/-/g, "")}C00100000`, kind: "call", expiry, strike: 100, quantity: 1, closed: 1 });
const shares: JournalLeg = { symbol: "NVDA", kind: "stock", expiry: null, strike: null, quantity: 100, closed: 100 };

const position = (id: string, realized: number | null, over: Partial<JournalPosition> = {}): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [call("2026-03-20")],
  opened_at: "2026-03-16T14:00:00+00:00", opened_on: "2026-03-16", closed_at: "2026-03-18T16:00:00+00:00", closed_on: "2026-03-18",
  days_held: 2, status: "closed", ended_by: "closed", origin: null, origin_position: null, open_cash: -300, close_cash: null,
  fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

describe("dteAtOpen", () => {
  it("counts the days from the trading day opened to the nearest expiry", () => {
    expect(dteAtOpen(position("a", 1, { legs: [call("2026-04-17"), call("2026-03-20")] }))).toBe(4);
    expect(dteAtOpen(position("a", 1, { opened_on: "2026-03-20" }))).toBe(0);
  });

  it("has none for shares", () => {
    expect(dteAtOpen(position("a", 1, { legs: [shares], structure: "stock" }))).toBeNull();
  });
});

describe("openedSession", () => {
  it("reads the opening fill in New York time, either side of daylight saving", () => {
    expect(openedSession(position("a", 1, { opened_at: "2026-03-16T13:45:00+00:00" }))).toBe("first 30 minutes"); // 9:45 EDT
    expect(openedSession(position("a", 1, { opened_at: "2026-01-12T14:45:00+00:00" }))).toBe("first 30 minutes"); // 9:45 EST
    expect(openedSession(position("a", 1, { opened_at: "2026-07-15T14:30:00+00:00" }))).toBe("morning"); // 10:30
    expect(openedSession(position("a", 1, { opened_at: "2026-07-15T17:00:00+00:00" }))).toBe("midday"); // 13:00
    expect(openedSession(position("a", 1, { opened_at: "2026-07-15T18:30:00+00:00" }))).toBe("afternoon"); // 14:30
    expect(openedSession(position("a", 1, { opened_at: "2026-07-15T19:45:00+00:00" }))).toBe("last 30 minutes"); // 15:45
    expect(openedSession(position("a", 1, { opened_at: "2026-07-15T12:00:00+00:00" }))).toBe("outside regular hours"); // 8:00
    expect(openedSession(position("a", 1, { opened_at: null }))).toBe("unknown");
  });

  it("closes at 1 pm on NYSE's half days", () => {
    // 27 Nov 2026, the day after Thanksgiving (EST).
    expect(openedSession(position("a", 1, { opened_at: "2026-11-27T17:15:00+00:00" }))).toBe("midday"); // 12:15
    expect(openedSession(position("a", 1, { opened_at: "2026-11-27T17:45:00+00:00" }))).toBe("last 30 minutes"); // 12:45
    expect(openedSession(position("a", 1, { opened_at: "2026-11-27T18:30:00+00:00" }))).toBe("outside regular hours"); // 13:30
    // The same hour on a full day is still midday.
    expect(openedSession(position("a", 1, { opened_at: "2026-11-30T18:30:00+00:00" }))).toBe("midday"); // 13:30
  });
});

describe("groupPositions", () => {
  const HISTORY = [
    position("a", 400, { structure: "call vertical, debit" }),
    position("b", -100, { structure: "call vertical, debit" }),
    position("c", 250, { structure: "long call" }),
    position("d", -300, { structure: "long put", underlying: "SPY" }),
    position("e", -50, { structure: "long put", underlying: "SPY" }),
    position("open", null, { status: "open", closed_at: null, closed_on: null, days_held: null }),
    position("partly", 80, { status: "partly_closed", closed_at: null, closed_on: null, days_held: null }),
  ];

  it("adds up each group of positions closed in full: count, win rate, total and average", () => {
    const groups = groupPositions(HISTORY, "structure");
    expect(groups.map((g) => [g.label, g.count, g.wins, g.total, g.average])).toEqual([
      ["call vertical, debit", 2, 1, 300, 150],
      ["long call", 1, 1, 250, 250],
      ["long put", 2, 0, -350, -175],
    ]);
    expect(groups.map((g) => g.winRate)).toEqual([0.5, 1, 0]);
  });

  it("orders groups with no natural order by their total, best first", () => {
    expect(groupPositions(HISTORY, "underlying").map((g) => [g.label, g.total])).toEqual([["NVDA", 550], ["SPY", -350]]);
  });

  it("marks a group of fewer than 5 positions as a small sample", () => {
    const many = Array.from({ length: 5 }, (_, i) => position(`m${i}`, 10, { structure: "iron condor" }));
    const groups = groupPositions([...many, position("x", 5)], "structure");
    expect(groups.map((g) => [g.label, g.small])).toEqual([["iron condor", false], ["long call", true]]);
  });

  it("keeps ordered buckets in their order, and leaves out the empty ones", () => {
    const dte = [
      position("far", 10, { legs: [call("2026-08-21")] }), // 158 days
      position("same", -20, { opened_on: "2026-03-20" }), // 0 days
      position("week", 30, { legs: [call("2026-03-20")] }), // 4 days
      position("stock", 5, { legs: [shares], structure: "stock" }),
    ];
    expect(groupPositions(dte, "dte").map((g) => g.label)).toEqual(["same day", "1–7 days", "over 90 days", "shares, no expiry"]);
    const held = [position("a", 1, { days_held: 9 }), position("b", 1, { days_held: 0 }), position("c", 1, { days_held: 1 }), position("d", 1, { days_held: 30 })];
    expect(groupPositions(held, "held").map((g) => g.label)).toEqual(["same day", "1 day", "6–20 days", "over 20 days"]);
  });

  it("groups by the weekday the position opened, Monday first", () => {
    const days = [
      position("fri", 1, { opened_on: "2026-03-20" }),
      position("mon", 1, { opened_on: "2026-03-16" }),
      position("wed", 1, { opened_on: "2026-03-18" }),
    ];
    expect(groupPositions(days, "weekday").map((g) => g.label)).toEqual(["Monday", "Wednesday", "Friday"]);
  });

  it("groups by the time of day the position opened, in session order", () => {
    const times = [
      position("late", 1, { opened_at: "2026-07-15T19:45:00+00:00" }),
      position("early", 1, { opened_at: "2026-07-15T13:40:00+00:00" }),
    ];
    expect(groupPositions(times, "session").map((g) => g.label)).toEqual(["first 30 minutes", "last 30 minutes"]);
  });
});

describe("availableDimensions", () => {
  it("offers the underlying only when there is more than one", () => {
    const one = [position("a", 1), position("b", 2)];
    expect(availableDimensions(one).map((d) => d.id)).toEqual(["structure", "dte", "held", "session", "weekday"]);
    expect(availableDimensions([...one, position("c", 3, { underlying: "SPY" })]).map((d) => d.id)).toContain("underlying");
  });
});
