import { describe, expect, it } from "vitest";

import type { Sentence } from "./options-text";
import type { PricedLeg } from "./options-strategy";
import type { JournalPosition, OwnerTrade } from "./owner-schemas";
import { feeEstimate, feeRates, feeSentence, recordOn, recordText, sameTicker, structureOf } from "./pretrade-owner";

const text = (s: Sentence | null) => (s === null ? null : s.map((p) => (typeof p === "string" ? p : `**${p.strong}**`)).join(""));

function fill(id: number, date: string, action: string | null, quantity: number | null, fees: number, extra: Partial<OwnerTrade> = {}): OwnerTrade {
  return {
    id, account: 1, executed_at: `${date}T15:00:00+00:00`, date, type: "Trade", sub_type: action, action,
    symbol: "NVDA  261218C00175000", underlying: "NVDA", instrument_type: "Equity Option", quantity, price: 1,
    value: 100, fees, net_value: 100 - fees, description: null, order_id: id, reverses_id: null, ...extra,
  };
}

const FILLS = [
  fill(1, "2026-11-02", "Sell to Open", 2, 2.28),
  fill(2, "2026-11-02", "Buy to Open", 2, 2.28),
  fill(3, "2026-12-01", "Buy to Close", 2, 0.28),
  fill(4, "2026-12-01", "Sell to Close", 1, 0.14),
];

describe("feeRates", () => {
  it("averages the fees per contract to open and to close", () => {
    const rates = feeRates(FILLS);
    expect(rates.open).toBeCloseTo(1.14, 9); // 4.56 over 4 contracts
    expect(rates.close).toBeCloseTo(0.14, 9); // 0.42 over 3
    expect(rates.opened).toBe(4);
    expect(rates.closed).toBe(3);
    expect(rates.through).toBe("2026-12-01");
  });

  it("counts only option fills that open or close a position", () => {
    const others = [
      fill(10, "2026-11-03", "Buy to Open", 100, 9, { instrument_type: "Equity", symbol: "NVDA" }), // shares
      fill(11, "2026-11-20", null, 2, 5, { type: "Receive Deliver", sub_type: "Assignment" }),
      fill(12, "2026-11-20", null, 2, 0, { type: "Receive Deliver", sub_type: "Expiration" }),
      fill(13, "2026-11-04", "Sell to Open", null, 3), // no quantity
      fill(14, "2026-11-04", "Sell to Open", 0, 3),
      fill(15, "2026-11-05", "Sell to Open", 1, 1, { instrument_type: "Future Option" }),
    ];
    expect(feeRates([...FILLS, ...others])).toEqual(feeRates(FILLS));
  });

  it("takes the year up to the newest fill", () => {
    const old = [fill(20, "2025-11-30", "Buy to Open", 1, 50), fill(21, "2025-12-01", "Buy to Open", 4, 4.56)];
    const rates = feeRates([...FILLS, ...old]);
    expect(rates.opened).toBe(8); // Dec 1, 2025 is in; Nov 30 isn't
    expect(rates.open).toBeCloseTo(9.12 / 8, 9);
  });

  it("drops a fill whose day isn't a date, rather than failing the page", () => {
    const bad = [
      fill(30, "2026-12-01T15:30:00Z", "Buy to Open", 1, 9), // a timestamp sorts above the day it's on
      fill(31, "n/a", "Buy to Open", 1, 9),
      fill(32, "99999-01-01", "Buy to Open", 1, 9),
      fill(33, "", "Buy to Open", 1, 9),
      fill(34, "2026-02-30", "Buy to Open", 1, 9), // no such day
      { ...fill(35, "x", "Buy to Open", 1, 9), date: null, executed_at: "garbage" },
    ];
    expect(feeRates([...FILLS, ...bad])).toEqual(feeRates(FILLS));
    expect(feeRates(bad)).toEqual({ open: null, close: null, opened: 0, closed: 0, through: null });
  });

  it("drops a fill that was reversed, and its reversal, as the journal does", () => {
    const busted = fill(40, "2026-11-10", "Buy to Open", 10, 6.5);
    const reversal = fill(41, "2026-11-10", "Sell to Close", 10, -6.5, { reverses_id: 40 });
    expect(feeRates([...FILLS, busted, reversal])).toEqual(feeRates(FILLS));
  });

  it("drops a fill of a size no order has", () => {
    const absurd = [fill(50, "2026-11-10", "Buy to Open", 1e12, 1), fill(51, "2026-11-10", "Buy to Open", 1.5, 1)];
    expect(feeRates([...FILLS, ...absurd])).toEqual(feeRates(FILLS));
  });

  it("counts a rebate against the rest", () => {
    const rates = feeRates([fill(1, "2026-11-02", "Buy to Open", 2, 2.3), fill(2, "2026-11-03", "Buy to Open", 2, -0.1)]);
    expect(rates.open).toBeCloseTo(0.55, 9);
  });

  it("has no rate without fills", () => {
    expect(feeRates([])).toEqual({ open: null, close: null, opened: 0, closed: 0, through: null });
    const opensOnly = feeRates(FILLS.slice(0, 2));
    expect(opensOnly.close).toBeNull();
    expect(opensOnly.closed).toBe(0);
  });
});

const RATES = feeRates(FILLS);

describe("feeEstimate", () => {
  it("prices opening and closing each leg, as a share of the most it can make", () => {
    const fees = feeEstimate(RATES, 2, 3.2); // a vertical making at most $320
    expect(fees.open).toBeCloseTo(2.28, 9);
    expect(fees.close).toBeCloseTo(0.28, 9);
    expect(fees.total).toBeCloseTo(2.56, 9);
    expect(fees.share).toBeCloseTo(2.56 / 320, 9);
  });

  it("has no share when the profit has no limit, or there's none to make", () => {
    expect(feeEstimate(RATES, 1, null).share).toBeNull();
    expect(feeEstimate(RATES, 2, 0).share).toBeNull();
    expect(feeEstimate(RATES, 2, -0.5).share).toBeNull();
  });

  it("leaves out a side it has nothing to go by for, and says so", () => {
    const fees = feeEstimate(feeRates(FILLS.slice(0, 2)), 2, 3.2);
    expect(fees.close).toBeNull();
    expect(fees.total).toBeCloseTo(2.28, 9);
    expect(fees.covers).toBe("open");
  });

  it("has nothing without fills", () => {
    expect(feeEstimate(feeRates([]), 2, 3.2)).toEqual({ open: null, close: null, total: null, share: null, covers: null });
  });
});

describe("feeSentence", () => {
  it("says the fees and their share of the most it can make", () => {
    expect(text(feeSentence(feeEstimate(RATES, 2, 3.2), 2))).toBe(
      "About **$2.56** to open and close these 2 legs at your average per contract: **0.8%** of the most it can make.",
    );
  });

  it("says when the most it can make has no limit", () => {
    expect(text(feeSentence(feeEstimate(RATES, 1, null), 1))).toBe(
      "About **$1.28** to open and close this leg at your average per contract; the most it can make has no limit.",
    );
  });

  it("names the side it left out", () => {
    expect(text(feeSentence(feeEstimate(feeRates(FILLS.slice(0, 2)), 2, 3.2), 2))).toBe(
      "About **$2.28** to open these 2 legs at your average per contract (no closing fills to go by): **0.7%** of the most it can make.",
    );
  });

  it("says when there's nothing to go by", () => {
    expect(text(feeSentence(feeEstimate(feeRates([]), 2, 3.2), 2))).toBe("No option fills in your trades to estimate the fees from.");
  });
});

const leg = (kind: "call" | "put", side: 1 | -1, strike: number, premium = 1): PricedLeg => ({ kind, side, strike, premium });

describe("structureOf", () => {
  it("names the builder's strategies as the journal names positions", () => {
    expect(structureOf([leg("call", 1, 165)], 3)).toBe("long call");
    expect(structureOf([leg("put", 1, 160)], 3)).toBe("long put");
    expect(structureOf([leg("call", 1, 165), leg("call", -1, 175)], 2)).toBe("call vertical, debit");
    expect(structureOf([leg("call", -1, 165), leg("call", 1, 175)], -2)).toBe("call vertical, credit");
    expect(structureOf([leg("put", -1, 160), leg("put", 1, 150)], -1.5)).toBe("put vertical, credit");
    expect(structureOf([leg("put", 1, 160), leg("put", -1, 150)], 1.5)).toBe("put vertical, debit");
    expect(structureOf([leg("call", 1, 165), leg("call", -1, 175)], 0)).toBe("call vertical");
  });

  it("names an iron condor, and an iron butterfly when the short strikes meet", () => {
    const condor = [leg("put", 1, 140), leg("put", -1, 150), leg("call", -1, 180), leg("call", 1, 190)];
    expect(structureOf(condor, -2.1)).toBe("iron condor, credit");
    const fly = [leg("put", 1, 150), leg("put", -1, 165), leg("call", -1, 165), leg("call", 1, 180)];
    expect(structureOf(fly, -6)).toBe("iron butterfly, credit");
  });

  it("calls anything else custom, never a guess", () => {
    const crossed = [leg("put", 1, 140), leg("put", -1, 185), leg("call", -1, 160), leg("call", 1, 190)];
    expect(structureOf(crossed, -4)).toBe("custom, 4 legs");
    expect(structureOf([leg("call", 1, 165), leg("call", 1, 175)], 4)).toBe("custom, 2 legs");
  });
});

describe("sameTicker", () => {
  it("matches tastytrade's form of a ticker to Yahoo's", () => {
    expect(sameTicker("BRK/B", "BRK-B")).toBe(true);
    expect(sameTicker("brk.b", "BRK-B")).toBe(true);
    expect(sameTicker("NVDA", "NVD")).toBe(false);
  });
});

function position(id: string, underlying: string, structure: string, realized: number | null, status: JournalPosition["status"] = "closed"): JournalPosition {
  return {
    id, account: 1, underlying, structure, legs: [], opened_at: "2026-10-01T15:00:00+00:00", closed_at: status === "closed" ? `2026-10-${id.padStart(2, "0")}T15:00:00+00:00` : null,
    opened_on: "2026-10-01", closed_on: null, days_held: null, status, ended_by: null, origin: null, origin_position: null,
    open_cash: null, close_cash: null, fees: 0, realized, rolled_from: null, rolled_to: null, note: null, transactions: [],
  };
}

const JOURNAL = [
  position("1", "NVDA", "call vertical, debit", 100),
  position("2", "NVDA", "call vertical, debit", -50),
  position("3", "AMD", "call vertical, debit", 30),
  position("4", "NVDA", "short put", 20),
  position("5", "NVDA", "call vertical, debit", null, "open"), // not closed: not counted
  position("6", "BRK/B", "short put", 40),
];

describe("recordOn", () => {
  it("adds up the positions closed in full on the structure, the ticker and both", () => {
    const record = recordOn(JOURNAL, "call vertical, debit", "NVDA");
    expect(record.structure).toMatchObject({ count: 3, wins: 2, total: 80 });
    expect(record.ticker).toMatchObject({ count: 3, wins: 2, total: 70 });
    expect(record.both).toMatchObject({ count: 2, wins: 1, total: 50, small: true });
  });

  it("finds a ticker in tastytrade's form", () => {
    expect(recordOn(JOURNAL, "short put", "BRK-B").ticker).toMatchObject({ count: 1, total: 40 });
  });

  it("has nothing where nothing closed", () => {
    expect(recordOn(JOURNAL, "iron condor, credit", "TSLA")).toEqual({ structure: null, ticker: null, both: null });
  });
});

describe("recordText", () => {
  it("says the count, the share won and the total", () => {
    expect(recordText(recordOn(JOURNAL, "call vertical, debit", "NVDA").structure)).toBe("3 closed, 67% won, +$80 (few to go by)");
    const five = recordOn([...JOURNAL, position("7", "NVDA", "call vertical, debit", 10), position("8", "NVDA", "call vertical, debit", 10)], "call vertical, debit", "NVDA");
    expect(recordText(five.structure)).toBe("5 closed, 80% won, +$100"); // the journal's small sample is under 5
    expect(recordText(recordOn(JOURNAL, "call vertical, debit", "NVDA").both)).toBe("2 closed, 50% won, +$50 (few to go by)");
    expect(recordText({ label: "x", count: 1, wins: 0, winRate: 0, total: -12.4, average: -12.4, small: true })).toBe("1 closed, 0% won, −$12 (few to go by)");
    expect(recordText(null)).toBe("none closed");
  });
});
