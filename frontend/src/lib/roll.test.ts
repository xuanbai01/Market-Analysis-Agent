import { describe, expect, it } from "vitest";

import type { PositionGroup, PositionLeg, RollQuotes } from "./owner-schemas";
import { daysAdded, defaultTarget, rollBreakevens, rollNet, rollableLegs } from "./roll";

const HELD = "2026-12-18";
const LATER = "2027-01-15";

function quote(bid: number | null, ask: number | null) {
  return { bid, ask, mark: null, iv: null, delta: null, gamma: null, theta: null, vega: null, updated_at: null };
}

function option(kind: "call" | "put", strike: number, quantity: number, average: number, bid: number | null, ask: number | null, extra: Partial<PositionLeg> = {}): PositionLeg {
  return {
    account: 1, kind, symbol: `SPY ${kind} ${strike}`, expiry: HELD, strike, quantity, multiplier: 100, average_open: average,
    adjusted: false, expires_at: `${HELD}T21:00:00Z`, quote: quote(bid, ask), ...extra,
  };
}

const stock = (quantity: number): PositionLeg => ({
  account: 1, kind: "stock", symbol: "SPY", expiry: null, strike: null, quantity, multiplier: 1, average_open: 600,
  adjusted: false, expires_at: null, quote: quote(670.9, 671.1),
});

function group(legs: PositionLeg[]): PositionGroup {
  const expiries = [...new Set(legs.map((l) => l.expiry).filter((e): e is string => e !== null))].sort();
  return { underlying: "SPY", symbol: "SPY", quote: null, expiries, legs };
}

function quotes(rows: { strike: number; call?: [number, number]; put?: [number, number] }[]): RollQuotes {
  return {
    symbol: "SPY", expiry: LATER, quoted_at: "2026-11-16T15:00:00Z", spot: 671, expiries: [HELD, LATER], strikes: rows.map((r) => r.strike),
    quotes: rows.map((r) => ({ strike: r.strike, call: r.call ? quote(...r.call) : null, put: r.put ? quote(...r.put) : null })),
    unlisted: [], source: "tastytrade",
  };
}

const SHORT_PUT = option("put", 650, -1, 5, 4.05, 4.15);

describe("rollableLegs", () => {
  it("rolls the option legs on the first expiry, and leaves shares and later legs", () => {
    const covered = group([stock(100), option("call", 700, -1, 3, 2.9, 3.1)]);
    expect(rollableLegs(covered)).toEqual({ legs: [covered.legs[1]] });
    const calendar = group([option("call", 700, -1, 3, 2.9, 3.1), option("call", 700, 1, 6, 5.9, 6.1, { expiry: LATER })]);
    expect(rollableLegs(calendar)).toEqual({ legs: [calendar.legs[0]] });
  });

  it("says why a holding can't be rolled here", () => {
    expect(rollableLegs(group([stock(100)]))).toEqual({ why: "No option to roll." });
    expect(rollableLegs(group([option("put", 650, -1, 5, 4, 4.1, { strike: null })]))).toEqual({ why: "A leg's strike isn't known." });
    expect(rollableLegs(group([option("put", 650, 0, 5, 4, 4.1)]))).toEqual({ why: "No option to roll." }); // nothing held
    const wide = group(Array.from({ length: 9 }, (_, i) => option("put", 600 + 5 * i, -1, 5, 4, 4.1)));
    expect(rollableLegs(wide)).toEqual({ why: "A roll here takes at most 8 strikes; this position has 9." });
    expect(rollableLegs(group([option("put", 650, -1, 5, 4, 4.1, { adjusted: true })]))).toEqual({
      why: "An adjusted contract (not 100 plain shares) can't be priced for a roll here.",
    });
  });
});

describe("rollNet", () => {
  it("closes a short put at its live quote and sells the later one: a credit", () => {
    const later = quotes([{ strike: 650, put: [7.9, 8.1] }]);
    // Buy back at 4.10 and sell at 8.00 at mid; at the ask (4.15) and the bid (7.90) at the natural price.
    expect(rollNet([{ leg: SHORT_PUT, strike: 650 }], later, "mid")).toBeCloseTo(390, 9);
    expect(rollNet([{ leg: SHORT_PUT, strike: 650 }], later, "natural")).toBeCloseTo(375, 9);
  });

  it("sells a long call and buys the new one, by its size", () => {
    const long = option("call", 175, 2, 4, 3.0, 3.2);
    const later = quotes([{ strike: 180, call: [2.5, 2.7] }]);
    expect(rollNet([{ leg: long, strike: 180 }], later, "mid")).toBeCloseTo(100, 9); // (3.10 − 2.60) × 200
    expect(rollNet([{ leg: long, strike: 180 }], later, "natural")).toBeCloseTo(60, 9); // (3.00 − 2.70) × 200
  });

  it("has no figure when a leg has no price on the basis", () => {
    expect(rollNet([{ leg: SHORT_PUT, strike: 655 }], quotes([{ strike: 650, put: [7.9, 8.1] }]), "mid")).toBeNull(); // not quoted
    expect(rollNet([{ leg: { ...SHORT_PUT, quote: null }, strike: 650 }], quotes([{ strike: 650, put: [7.9, 8.1] }]), "mid")).toBeNull();
    // Nothing bid for the new put: nothing to sell it for, at the natural price or at mid.
    expect(rollNet([{ leg: SHORT_PUT, strike: 650 }], quotes([{ strike: 650, put: [0, 8.1] }]), "natural")).toBeNull();
    expect(rollNet([{ leg: SHORT_PUT, strike: 650 }], quotes([{ strike: 650, put: [0, 8.1] }]), "mid")).toBeNull();
    // A one-sided held quote (no bid) has no mid either.
    expect(rollNet([{ leg: option("put", 650, -1, 5, null, 4.15), strike: 650 }], quotes([{ strike: 650, put: [7.9, 8.1] }]), "mid")).toBeNull();
  });
});

describe("rollBreakevens", () => {
  it("counts what the position has taken in so far and the roll's credit", () => {
    // Opened for 5.00, rolled for 3.90 more: 8.90 a share under the 650 strike.
    expect(rollBreakevens(group([SHORT_PUT]), [{ leg: SHORT_PUT, strike: 650 }], 390)).toEqual([expect.closeTo(641.1, 9)]);
    expect(rollBreakevens(group([SHORT_PUT]), [{ leg: SHORT_PUT, strike: 645 }], 375)).toEqual([expect.closeTo(636.25, 9)]);
  });

  it("works a vertical out from its legs", () => {
    const long = option("put", 640, 1, 2, 1.4, 1.5);
    const held = group([SHORT_PUT, long]);
    // A credit of 3.00 to open, 1.00 more to roll: 4.00 under the short 650.
    expect(rollBreakevens(held, [{ leg: SHORT_PUT, strike: 650 }, { leg: long, strike: 640 }], 100)).toEqual([expect.closeTo(646, 9)]);
  });

  it("has none when shares, a later leg or uneven sizes are part of it", () => {
    const call = option("call", 700, -1, 3, 2.9, 3.1);
    expect(rollBreakevens(group([stock(100), call]), [{ leg: call, strike: 700 }], 100)).toBeNull();
    const later = option("call", 700, 1, 6, 5.9, 6.1, { expiry: LATER });
    expect(rollBreakevens(group([call, later]), [{ leg: call, strike: 700 }], 100)).toBeNull();
    const two = option("put", 640, 2, 2, 1.4, 1.5);
    expect(rollBreakevens(group([SHORT_PUT, two]), [{ leg: SHORT_PUT, strike: 650 }, { leg: two, strike: 640 }], 100)).toBeNull();
    const noOpen = { ...SHORT_PUT, average_open: null };
    expect(rollBreakevens(group([noOpen]), [{ leg: noOpen, strike: 650 }], 100)).toBeNull(); // no open price to count from
  });
});

describe("daysAdded and defaultTarget", () => {
  it("counts the calendar days a roll adds", () => {
    expect(daysAdded(HELD, LATER)).toBe(28);
  });

  it("starts on the next expiry after the held one", () => {
    expect(defaultTarget([HELD, "2026-12-26", LATER], HELD)).toBe("2026-12-26");
    expect(defaultTarget([HELD], HELD)).toBeNull();
  });
});
