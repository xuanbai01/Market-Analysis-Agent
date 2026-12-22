import { describe, expect, it } from "vitest";

import { OwnerTradeSchema } from "./owner-schemas";
import { contractLabel, tradeTime } from "./trades-format";

const trade = (over: object) => OwnerTradeSchema.parse({ id: 1, account: 1, ...over });

describe("tradeTime", () => {
  it("reads as a date and a time, without seconds", () => {
    expect(tradeTime(trade({ executed_at: "2026-11-03T15:00:00Z" }))).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 2026, \d{1,2}:\d{2}\s?[AP]M$/);
  });

  it("falls back to the date, then a dash", () => {
    expect(tradeTime(trade({ date: "2026-11-03" }))).toBe("2026-11-03");
    expect(tradeTime(trade({}))).toBe("—");
  });
});

describe("contractLabel", () => {
  it("reads an OCC option symbol as its expiry, strike and side", () => {
    expect(contractLabel("SPY   261218P00640000")).toBe("SPY Dec 18 '26 $640 put");
    expect(contractLabel("NVDA 270115C00200000")).toBe("NVDA Jan 15 '27 $200 call");
    expect(contractLabel("AMD261120P00142500")).toBe("AMD Nov 20 '26 $142.50 put");
  });

  it("leaves anything else as it is: a stock, a future, nothing", () => {
    expect(contractLabel("SPY")).toBe("SPY");
    expect(contractLabel("/ESZ6")).toBe("/ESZ6");
    expect(contractLabel(null)).toBe("—");
  });
});
