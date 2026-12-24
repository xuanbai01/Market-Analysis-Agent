import { describe, expect, it } from "vitest";

import { changeLabel, keyStatsSentence, rangePosition, versusAverage, yearRange } from "./key-stats";

const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);

describe("yearRange", () => {
  it("is the low and the high with their dates, over the points it has", () => {
    const points = [0.3, 0.25, 0.4, 0.35].map((value, i) => ({ date: day(i), value }));
    expect(yearRange(points)).toEqual({
      low: { date: day(1), value: 0.25 },
      high: { date: day(2), value: 0.4 },
      sessions: 4,
      since: day(0),
    });
  });

  it("keeps the year before the last point, so an old extreme drops out", () => {
    const points = [
      { date: "2025-01-02", value: 0.9 }, // more than a year before the last
      { date: "2025-06-02", value: 0.2 },
      { date: "2026-01-05", value: 0.3 },
    ];
    expect(yearRange(points)).toEqual({
      low: { date: "2025-06-02", value: 0.2 },
      high: { date: "2026-01-05", value: 0.3 },
      sessions: 2,
      since: "2025-06-02",
    });
  });

  it("takes the first date of a tied extreme", () => {
    const points = [0.3, 0.3, 0.2, 0.2].map((value, i) => ({ date: day(i), value }));
    expect(yearRange(points)).toMatchObject({ low: { date: day(2) }, high: { date: day(0) } });
  });

  it("is nothing with fewer than two points", () => {
    expect(yearRange([])).toBeNull();
    expect(yearRange([{ date: day(0), value: 0.3 }])).toBeNull();
  });
});

describe("versusAverage", () => {
  it("sets the last value against the mean of the ones before it", () => {
    const result = versusAverage([100, 200, 300, 330]);
    expect(result).toMatchObject({ latest: 330, average: 200, sessions: 3 });
    expect(result?.change).toBeCloseTo(0.65, 12);
  });

  it("averages at most the window before the last", () => {
    const values = [1000, ...Array.from({ length: 30 }, () => 100), 110];
    expect(versusAverage(values)).toMatchObject({ average: 100, sessions: 30 });
    expect(versusAverage([50, 100, 100, 120], 2)).toMatchObject({ average: 100, sessions: 2 });
  });

  it("is nothing without a session before the last, or with nothing traded before it", () => {
    expect(versusAverage([100])).toBeNull();
    expect(versusAverage([])).toBeNull();
    expect(versusAverage([0, 0, 50])).toBeNull();
  });
});

describe("changeLabel", () => {
  it("rounds to whole percent, the sign after rounding", () => {
    expect(changeLabel(0.654)).toBe("+65%");
    expect(changeLabel(-0.051)).toBe("\u22125%");
    expect(changeLabel(-0.004)).toBe("0%");
  });
});

describe("rangePosition", () => {
  it("is where a value sits from the low to the high, held to the range", () => {
    expect(rangePosition(10, 20, 15)).toBe(0.5);
    expect(rangePosition(10, 20, 25)).toBe(1);
    expect(rangePosition(10, 20, 5)).toBe(0);
    expect(rangePosition(10, 10, 10)).toBe(0.5);
  });
});

describe("keyStatsSentence", () => {
  const history = (values: number[]) => ({
    points: values.map((iv30, i) => ({ date: day(i), iv30 })),
    sessions: values.length, since: day(0), percentile: null, rank: null,
  });
  const session = (date: string, call_volume: number) => ({ date, call: 1, put: 1, call_volume, put_volume: 0, expiries: 1, listed: 1 });
  const text = (s: ReturnType<typeof keyStatsSentence>) => s?.map((p) => (typeof p === "string" ? p : p.strong)).join("") ?? null;

  it("places IV30 near the low, the middle or the high of what's stored", () => {
    const base = { history: history([0.2, 0.3, 0.4]), open_interest_history: [] };
    expect(text(keyStatsSentence({ ...base, iv30: 0.38 }))).toBe("IV30 of 38.0% is near the high of the 3 sessions stored.");
    expect(text(keyStatsSentence({ ...base, iv30: 0.3 }))).toBe("IV30 of 30.0% is near the middle of the 3 sessions stored.");
    expect(text(keyStatsSentence({ ...base, iv30: 0.21 }))).toBe("IV30 of 21.0% is near the low of the 3 sessions stored.");
    expect(text(keyStatsSentence({ ...base, iv30: 0.1 }))).toBe("IV30 of 10.0% is below every one of the 3 sessions stored.");
  });

  it("says a quieter session in fewer contracts, and one like the rest as about as many", () => {
    const iv = { iv30: null, history: history([]) };
    const quiet = [session("2026-11-12", 100), session("2026-11-13", 80)];
    expect(text(keyStatsSentence({ ...iv, open_interest_history: quiet }))).toBe(
      "On Nov 13 options traded 20% fewer contracts than their 1-session average.",
    );
    const level = [session("2026-11-12", 100), session("2026-11-13", 100.2)];
    expect(text(keyStatsSentence({ ...iv, open_interest_history: level }))).toBe(
      "On Nov 13 options traded about as many contracts as their 1-session average.",
    );
  });

  it("is nothing with neither", () => {
    expect(keyStatsSentence({ iv30: null, history: history([]), open_interest_history: [] })).toBeNull();
  });
});
