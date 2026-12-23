import { describe, expect, it } from "vitest";

import type { ExpiryOpenInterest, OpenInterestByStrike } from "./options-schemas";
import {
  DEFAULT_TICKERS,
  MAX_TICKERS,
  WINDOWS,
  inWindow,
  parseRange,
  parseTickers,
  parseWindow,
  sumWindow,
  walls,
  windowKey,
} from "./walls";

describe("the page's state in its URL", () => {
  it("reads tickers upper-cased, once each, dropping what isn't one", () => {
    expect(parseTickers(null)).toEqual([...DEFAULT_TICKERS]);
    expect(parseTickers("spy, QQQ,spy,,../x,BRK.B")).toEqual(["SPY", "QQQ", "BRK.B"]);
    expect(parseTickers("A,B,C,D,E,F,G,H")).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"].slice(0, MAX_TICKERS));
    // Nothing usable left: the defaults, never an empty page (#187's review).
    expect(parseTickers("")).toEqual([...DEFAULT_TICKERS]);
    expect(parseTickers("../x,,")).toEqual([...DEFAULT_TICKERS]);
  });

  it("reads a window chip or one expiry, else a week", () => {
    expect(parseWindow("30")).toEqual({ kind: "within", days: 30 });
    expect(parseWindow("30+")).toEqual({ kind: "beyond", days: 30 });
    expect(parseWindow("e:2027-01-15")).toEqual({ kind: "expiry", expiry: "2027-01-15" });
    expect(parseWindow("e:Friday")).toEqual({ kind: "within", days: 7 });
    // Shaped like a date but not one: no such expiry (#187's second review).
    expect(parseWindow("e:2027-13-45")).toEqual({ kind: "within", days: 7 });
    expect(parseWindow("e:2027-02-30")).toEqual({ kind: "within", days: 7 });
    expect(parseWindow(null)).toEqual({ kind: "within", days: 7 });
    for (const w of [...WINDOWS.map((c) => c.window), { kind: "expiry" as const, expiry: "2027-01-15" }]) {
      expect(parseWindow(windowKey(w))).toEqual(w);
    }
  });

  it("reads a range the page offers, else 10%", () => {
    expect([parseRange("5"), parseRange("20"), parseRange("13"), parseRange(null)]).toEqual([0.05, 0.2, 0.1, 0.1]);
  });
});

function expiry(over: Partial<ExpiryOpenInterest>): ExpiryOpenInterest {
  return {
    expiry: "2026-12-24", days: 1, call_open_interest: 0, put_open_interest: 0, max_pain: null,
    strikes: [], calls: [], puts: [], ...over,
  };
}

const DATA: OpenInterestByStrike = {
  symbol: "SPY", trade_date: "2026-12-23", as_of: "2026-12-23T21:00:00Z", spot: 100, band: 0.3, sessions: ["2026-12-23"],
  expiries: [
    expiry({ expiry: "2026-12-24", days: 1, call_open_interest: 900, put_open_interest: 800, max_pain: 99,
      strikes: [80, 95, 100, 105], calls: [1, 10, 20, 30], puts: [500, 40, 20, 5] }),
    expiry({ expiry: "2026-12-30", days: 7, call_open_interest: 90, put_open_interest: 80, max_pain: 101,
      strikes: [95, 105, 110], calls: [5, 50, 60], puts: [70, 6, 1] }),
    expiry({ expiry: "2027-01-15", days: 23, call_open_interest: 9000, put_open_interest: 8000, max_pain: 100,
      strikes: [100], calls: [1000], puts: [1000] }),
    expiry({ expiry: "2027-03-19", days: 86, call_open_interest: 5, put_open_interest: 5, max_pain: 100,
      strikes: [100], calls: [5], puts: [5] }),
  ],
};

describe("inWindow", () => {
  it("takes expiries by days to expiry, or one expiry", () => {
    const pick = (w: Parameters<typeof inWindow>[1]) => DATA.expiries.filter((e) => inWindow(e, w)).map((e) => e.days);
    expect(pick({ kind: "within", days: 1 })).toEqual([1]);
    expect(pick({ kind: "within", days: 7 })).toEqual([1, 7]);
    expect(pick({ kind: "within", days: 30 })).toEqual([1, 7, 23]);
    expect(pick({ kind: "beyond", days: 30 })).toEqual([86]);
    expect(pick({ kind: "expiry", expiry: "2026-12-30" })).toEqual([7]);
  });

  it("offers the windows optioncharts.io does, in order", () => {
    expect(WINDOWS.map((w) => w.label)).toEqual(["≤1D", "≤7D", "≤30D", ">30D"]);
  });
});

describe("sumWindow", () => {
  it("adds the window's expiries strike by strike within the range shown", () => {
    const sum = sumWindow(DATA, { kind: "within", days: 7 }, 0.1);
    // 80 is 20% from the price, outside a 10% range; 110 is at its edge.
    expect(sum.points).toEqual([
      { strike: 95, call: 15, put: 110 },
      { strike: 100, call: 20, put: 20 },
      { strike: 105, call: 80, put: 11 },
      { strike: 110, call: 60, put: 1 },
    ]);
    expect(sum.expiries.map((e) => e.expiry)).toEqual(["2026-12-24", "2026-12-30"]);
    // The totals are every strike's, not only the range's.
    expect([sum.callTotal, sum.putTotal]).toEqual([990, 880]);
  });

  it("has a max pain only for one expiry", () => {
    expect(sumWindow(DATA, { kind: "within", days: 7 }, 0.1).maxPain).toBeNull();
    expect(sumWindow(DATA, { kind: "expiry", expiry: "2026-12-30" }, 0.1).maxPain).toBe(101);
    expect(sumWindow(DATA, { kind: "within", days: 1 }, 0.1).maxPain).toBe(99);
  });

  it("is empty when no expiry falls in the window", () => {
    const sum = sumWindow(DATA, { kind: "expiry", expiry: "2026-12-25" }, 0.1);
    expect(sum.expiries).toEqual([]);
    expect(sum.points).toEqual([]);
    expect([sum.callTotal, sum.putTotal, sum.maxPain]).toEqual([0, 0, null]);
  });
});

describe("walls", () => {
  it("is the most calls above the price and the most puts below it", () => {
    const points = [
      { strike: 90, call: 0, put: 300 },
      { strike: 95, call: 900, put: 100 }, // calls below the price don't count
      { strike: 100, call: 50, put: 999 }, // at the price: neither side
      { strike: 105, call: 200, put: 0 },
      { strike: 110, call: 400, put: 500 }, // puts above the price don't count
    ];
    expect(walls(points, 100)).toEqual({ call: 110, put: 90 });
  });

  it("takes the nearer strike on a tie, and none on a side with nothing open", () => {
    const points = [
      { strike: 90, call: 0, put: 0 },
      { strike: 102, call: 50, put: 0 },
      { strike: 104, call: 50, put: 0 },
    ];
    expect(walls(points, 100)).toEqual({ call: 102, put: null });
  });
});
