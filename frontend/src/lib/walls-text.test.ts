import { describe, expect, it } from "vitest";

import type { WindowSum } from "./walls";
import { awayFromPrice, putsPerCall, strikeLabel, wallsSentence } from "./walls-text";

function sum(over: Partial<WindowSum>): WindowSum {
  return { expiries: [], points: [], callTotal: 0, putTotal: 0, maxPain: null, ...over };
}

const ONE = { expiry: "2026-12-24", days: 1, call_open_interest: 0, put_open_interest: 0, max_pain: null, strikes: [], calls: [], puts: [] };

describe("wallsSentence", () => {
  it("names the open interest at every strike, then the walls within the range shown", () => {
    // The walls come from the range on screen, the count from every strike:
    // the sentence says which is which (#187's review).
    const s = sum({ expiries: [ONE, { ...ONE, expiry: "2026-12-30" }], callTotal: 1_200_000, putTotal: 900_000 });
    expect(wallsSentence("SPY", s, { call: 740, put: 725 }, 728.7, 0.1)).toBe(
      "2.10M contracts open across every strike of 2 expiries. Within 10% of the price, most calls above it are at $740 (+1.6%), and most puts below it are at $725 (−0.5%).",
    );
    expect(wallsSentence("SPY", s, { call: null, put: 725 }, 728.7, 0.1)).toBe(
      "2.10M contracts open across every strike of 2 expiries. Within 10% of the price, no calls are open above it, and most puts below it are at $725 (−0.5%).",
    );
  });

  it("says when a side has nothing open, and when no expiry falls in the window", () => {
    const s = sum({ expiries: [ONE], callTotal: 820, putTotal: 0 });
    expect(wallsSentence("NVDA", s, { call: 140, put: null }, 134.93, 0.05)).toBe(
      "820 contracts open across every strike of 1 expiry. Within 5% of the price, most calls above it are at $140 (+3.8%), and no puts are open below it.",
    );
    expect(wallsSentence("NVDA", s, { call: null, put: null }, 134.93, 0.05)).toBe(
      "820 contracts open across every strike of 1 expiry. Within 5% of the price, no calls are open above it, and no puts are open below it.",
    );
    expect(wallsSentence("NVDA", sum({}), { call: null, put: null }, 134.93, 0.1)).toBe("NVDA lists no expiry in this window.");
  });
});

describe("labels", () => {
  it("writes strikes as they're listed and distances with a real minus", () => {
    expect([strikeLabel(740), strikeLabel(132.5)]).toEqual(["$740", "$132.5"]);
    expect([awayFromPrice(740, 728.7), awayFromPrice(725, 728.7)]).toEqual(["+1.6%", "−0.5%"]);
    // Rounding to nothing carries no sign: a hair below isn't "+0.0%" (#187's second review).
    expect([awayFromPrice(728.7, 728.7), awayFromPrice(728.69, 728.7), awayFromPrice(728.71, 728.7)]).toEqual(["0.0%", "0.0%", "0.0%"]);
  });

  it("gives puts per call, or a dash with no calls", () => {
    expect(putsPerCall(sum({ callTotal: 1000, putTotal: 710 }))).toBe("0.71");
    expect(putsPerCall(sum({}))).toBe("—");
  });
});
