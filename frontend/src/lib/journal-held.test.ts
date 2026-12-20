import { describe, expect, it } from "vitest";

import { closedEarly, earlyEdge, heldCountSentence, heldSentence, heldSummary, scopeHeld } from "./journal-held";
import { type HeldToExpiry, HeldToExpirySchema, type JournalPosition, JournalPositionSchema } from "./owner-schemas";

const DATA: HeldToExpiry = HeldToExpirySchema.parse({
  positions: [
    { id: "order-1", underlying: "NVDA", expiry: "2026-12-18", closed_on: "2026-10-21", settle: 178, realized: 80, held: -120 },
    { id: "order-2", underlying: "AMD", expiry: "2026-11-20", closed_on: "2026-11-02", settle: 150, realized: 120, held: 300 },
    { id: "order-3", underlying: "NVDA", expiry: "2026-10-16", closed_on: "2026-10-01", settle: 170, realized: -60.5, held: -60.5 },
  ],
  not_yet: [{ id: "order-4", underlying: "NVDA", expiry: "2027-01-15", reason: "its expiry hasn't closed yet" }],
  left_out: [{ id: "order-5", underlying: "SPX", expiry: "2026-12-18", reason: "an index option: it settles on an index print, not a stock's close" }],
});

function position(overrides: Partial<JournalPosition>): JournalPosition {
  return JournalPositionSchema.parse({
    id: "order-9", account: 1, underlying: "NVDA", structure: "short call", status: "closed", ended_by: "closed",
    legs: [{ symbol: "NVDA  261218C00175000", kind: "call", expiry: "2026-12-18", strike: 175, quantity: -1, closed: 1 }],
    realized: 100, ...overrides,
  });
}

describe("scopeHeld", () => {
  it("keeps everything for All, newest close first", () => {
    const scope = scopeHeld(DATA, "");
    expect(scope.positions.map((p) => p.id)).toEqual(["order-2", "order-1", "order-3"]);
    expect(scope.notYet).toHaveLength(1);
    expect(scope.leftOut).toHaveLength(1);
  });

  it("keeps one underlying's rows, the not-yet and left-out ones too", () => {
    const scope = scopeHeld(DATA, "NVDA");
    expect(scope.positions.map((p) => p.id)).toEqual(["order-1", "order-3"]);
    expect(scope.notYet.map((o) => o.id)).toEqual(["order-4"]);
    expect(scope.leftOut).toEqual([]);
  });
});

describe("heldSummary", () => {
  it("adds up what closing early made against holding, and counts which did better", () => {
    const s = heldSummary(scopeHeld(DATA, "").positions);
    expect(s).not.toBeNull();
    expect(s?.count).toBe(3);
    expect(s?.made).toBeCloseTo(139.5);
    expect(s?.held).toBeCloseTo(119.5);
    expect(s?.edge).toBeCloseTo(20);
    // NVDA's vertical: closing early made 200 more; AMD's: holding 180 more; the third the same.
    expect([s?.earlyBetter, s?.holdingBetter, s?.same]).toEqual([1, 1, 1]);
  });

  it("takes the edge from the whole-dollar figures, so the three shown add up", () => {
    const s = heldSummary([
      { id: "a", underlying: "NVDA", expiry: "2026-11-20", closed_on: "2026-11-13", settle: 125.53, realized: 616.2, held: 0 },
      { id: "b", underlying: "NVDA", expiry: "2026-11-20", closed_on: "2026-11-13", settle: 125.53, realized: 0, held: 387.6 },
    ])!;
    expect([Math.round(s.made), Math.round(s.held), s.edge]).toEqual([616, 388, 228]);
  });

  it("is nothing for no positions", () => {
    expect(heldSummary([])).toBeNull();
  });

  it("measures the edge as what closing early made over holding", () => {
    expect(earlyEdge(DATA.positions[0])).toBeCloseTo(200);
    expect(earlyEdge(DATA.positions[1])).toBeCloseTo(-180);
  });
});

describe("the sentences", () => {
  it("says which way the whole comparison went, and by how much", () => {
    expect(heldSentence(heldSummary(DATA.positions)!)).toBe("Closing early made $20 more than holding to expiry would have, over 3 positions closed early.");
    expect(heldSentence(heldSummary([DATA.positions[1]])!)).toBe(
      "Holding to expiry would have made $180 more than closing early, over 1 position closed early.",
    );
    expect(heldSentence(heldSummary([DATA.positions[2]])!)).toBe(
      "Over 1 position closed early, closing early made about what holding to expiry would have.",
    );
  });

  it("counts which did better, naming a lone position as it", () => {
    expect(heldCountSentence(heldSummary(DATA.positions)!)).toBe(
      "Holding would have done better on 1 of them and closing early on 1; on 1 they'd have come to the same.",
    );
    expect(heldCountSentence(heldSummary([DATA.positions[0]])!)).toBe("Closing it early did better.");
    expect(heldCountSentence(heldSummary([DATA.positions[1]])!)).toBe("Holding it would have done better.");
    expect(heldCountSentence(heldSummary([DATA.positions[2]])!)).toBe("Holding it would have come to the same.");
    const two = heldSummary([DATA.positions[1], { ...DATA.positions[1], id: "x" }])!;
    expect(heldCountSentence(two)).toBe("Holding would have done better on 2 of them and closing early on none.");
  });
});

describe("closedEarly", () => {
  it("is an option position closed in full by trades", () => {
    expect(closedEarly(position({}))).toBe(true);
    expect(closedEarly(position({ ended_by: "expired" }))).toBe(false);
    expect(closedEarly(position({ status: "partly_closed" }))).toBe(false);
    expect(closedEarly(position({ legs: [{ symbol: "NVDA", kind: "stock", expiry: null, strike: null, quantity: 100, closed: 100 }] }))).toBe(false);
  });
});
