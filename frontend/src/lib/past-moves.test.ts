import { describe, expect, it } from "vitest";

import { MIN_WINDOWS, pastMoveShare } from "./past-moves";

// Closes rising 1% a session: every 5-session move is +5.1%.
const RISING = Array.from({ length: 40 }, (_, i) => 100 * 1.01 ** i);
/** In profit above ``k`` (a P&L of price less k). */
const above = (k: number) => (price: number) => price - k;

describe("pastMoveShare", () => {
  it("applies each window's move to today's price", () => {
    expect(pastMoveShare(RISING, 5, 200, above(205))).toEqual({ share: 1, windows: 35, years: 39 / 252 });
    expect(pastMoveShare(RISING, 5, 200, above(211))?.share).toBe(0); // 200 × 1.051 = 210.2
  });

  it("counts a P&L of exactly zero as no profit", () => {
    const flat = Array.from({ length: 40 }, () => 100);
    expect(pastMoveShare(flat, 5, 200, above(200))?.share).toBe(0);
  });

  it("skips a window that starts or ends on a close that isn't a price", () => {
    const gaps = [...RISING];
    gaps[0] = 0;
    gaps[10] = Number.NaN;
    // Window 0 starts on 0; windows 5 and 10 end and start on NaN.
    expect(pastMoveShare(gaps, 5, 200, above(205))).toEqual({ share: 1, windows: 32, years: 39 / 252 });
  });

  it("says nothing from too few windows, or with no session left", () => {
    expect(pastMoveShare(RISING.slice(0, MIN_WINDOWS + 4), 5, 200, above(205))).toBeNull();
    expect(pastMoveShare(RISING.slice(0, MIN_WINDOWS + 5), 5, 200, above(205))?.windows).toBe(MIN_WINDOWS);
    expect(pastMoveShare(RISING, 0, 200, above(205))).toBeNull();
  });

  it("says nothing when the P&L can't be told at a price", () => {
    expect(pastMoveShare(RISING, 5, 200, () => null)).toBeNull();
  });
});
