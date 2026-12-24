import { describe, expect, it } from "vitest";

import type { MacroEventMove } from "./options-schemas";
import { macroSentence, normalDayMove, volCurveFor } from "./macro-text";

const text = (s: ReturnType<typeof macroSentence>) => s?.map((p) => (typeof p === "string" ? p : p.strong)).join("") ?? null;

function event(day: string, label: string, move: number | null, base: number | null = 0.1125, refused: string | null = null): MacroEventMove {
  return {
    day, kinds: ["cpi"], label, implied_move: move, event_sigma: move === null ? null : move / 0.7979,
    base_vol: base, method: move === null ? null : "before_and_after", refused, expiries: [],
  };
}

describe("normalDayMove", () => {
  it("is a normal session's expected absolute move, from the base volatility", () => {
    // √(2/π) · 15% / √252
    expect(normalDayMove(0.15)).toBeCloseTo(Math.sqrt(2 / Math.PI) * 0.15 / Math.sqrt(252), 12);
    expect(normalDayMove(null)).toBeNull();
  });
});

describe("macroSentence", () => {
  it("names the biggest priced move against a normal day's", () => {
    const events = [
      event("2027-01-08", "Jobs report", 0.0072),
      event("2027-01-27", "FOMC decision", 0.011),
      event("2027-01-13", "CPI", 0.0087),
    ];
    expect(text(macroSentence(events))).toBe(
      "Options price the biggest move for the FOMC decision on Jan 27: ±1.10%, 1.9 times a normal day's ±0.57%.",
    );
  });

  it("leaves out the comparison without a base, and is nothing with no move read", () => {
    expect(text(macroSentence([event("2027-01-13", "CPI", 0.0087, null)]))).toBe("Options price the biggest move for the CPI on Jan 13: ±0.87%.");
    expect(macroSentence([event("2027-02-05", "Jobs report", null, null, "the listed expiries don't separate it")])).toBeNull();
    expect(macroSentence([])).toBeNull();
  });
});

describe("volCurveFor", () => {
  const curve = [
    { symbol: "^VIX", label: "VIX", tracks: "S&P 500", days: 30, value: 15.68, as_of: "2026-12-23" },
    { symbol: "^VIX9D", label: "VIX9D", tracks: "S&P 500", days: 9, value: 12.75, as_of: "2026-12-23" },
    { symbol: "^VXN", label: "VXN", tracks: "Nasdaq-100", days: 30, value: 21.07, as_of: "2026-12-23" },
  ];

  it("gives SPY the S&P 500's indexes and QQQ the Nasdaq-100's, as fractions by days", () => {
    expect(volCurveFor("SPY", curve)).toEqual({
      tracks: "S&P 500",
      points: [{ label: "VIX9D", days: 9, iv: 0.1275 }, { label: "VIX", days: 30, iv: 0.1568 }],
    });
    expect(volCurveFor("qqq", curve)?.points).toEqual([{ label: "VXN", days: 30, iv: 0.2107 }]);
  });

  it("is nothing for a ticker no index is computed from, or with no curve", () => {
    expect(volCurveFor("NVDA", curve)).toBeNull();
    expect(volCurveFor("SPY", [])).toBeNull();
  });
});
