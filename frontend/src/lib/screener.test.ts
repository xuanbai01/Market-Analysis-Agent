import { describe, expect, it } from "vitest";

import type { Screener, ScreenerRow } from "./owner-schemas";
import { ivOverHv, reportLabel, screenerSentence, sortRows } from "./screener";

function row(symbol: string, over: Partial<ScreenerRow["metrics"]> = {}, rest: Partial<ScreenerRow> = {}): ScreenerRow {
  return {
    symbol,
    metrics: { iv_index: 0.3, iv30: 0.3, iv_rank: 0.5, iv_percentile: 0.5, hv30: 0.25, hv60: 0.26, hv90: 0.27, updated_at: null, ...over },
    expected_move_30d: 0.086,
    next_report: null,
    report_time: null,
    report_estimated: false,
    days_to_report: null,
    ...rest,
  };
}

describe("ivOverHv", () => {
  it("is IV30 less HV30, or none without both", () => {
    expect(ivOverHv(row("A", { iv30: 0.42, hv30: 0.35 }))).toBeCloseTo(0.07, 12);
    expect(ivOverHv(row("A", { hv30: null }))).toBeNull();
  });
});

describe("sortRows", () => {
  const rows = [row("A", { iv_rank: 0.2 }), row("B", { iv_rank: null }), row("C", { iv_rank: 0.9 })];

  it("keeps the watchlist's order unsorted", () => {
    expect(sortRows(rows, null).map((r) => r.symbol)).toEqual(["A", "B", "C"]);
  });

  it("sorts by a column either way, a missing figure last both ways", () => {
    expect(sortRows(rows, { key: "rank", desc: true }).map((r) => r.symbol)).toEqual(["C", "A", "B"]);
    expect(sortRows(rows, { key: "rank", desc: false }).map((r) => r.symbol)).toEqual(["A", "C", "B"]);
  });

  it("sorts by days to the report, nearest first", () => {
    const dated = [row("A", {}, { days_to_report: 40 }), row("B"), row("C", {}, { days_to_report: 3 })];
    expect(sortRows(dated, { key: "report", desc: false }).map((r) => r.symbol)).toEqual(["C", "A", "B"]);
  });
});

describe("reportLabel", () => {
  it("gives the date, the days away, the time and an estimate", () => {
    expect(reportLabel(row("A", {}, { next_report: "2027-01-28", days_to_report: 36, report_time: "AMC", report_estimated: true }))).toBe(
      "Jan 28 · 36 days · after the close · est.",
    );
    expect(reportLabel(row("A", {}, { next_report: "2026-12-24", days_to_report: 1, report_time: "BMO" }))).toBe("Dec 24 · 1 day · before the open");
    expect(reportLabel(row("A", {}, { next_report: "2026-12-23", days_to_report: 0 }))).toBe("Dec 23 · today");
    // No flag from tastytrade: unknown, not confirmed.
    expect(reportLabel(row("A", {}, { next_report: "2027-01-28", days_to_report: 36, report_estimated: null }))).toBe("Jan 28 · 36 days · unconfirmed");
  });

  it("is a dash with no report ahead", () => {
    expect(reportLabel(row("SPY"))).toBe("—");
  });
});

describe("screenerSentence", () => {
  const text = (s: ReturnType<typeof screenerSentence>) => s?.map((p) => (typeof p === "string" ? p : p.strong)).join("") ?? null;
  const screen = (rows: ScreenerRow[]): Screener => ({ as_of: "2026-12-23T15:00:00Z", rows, missing: [], source: "tastytrade" });

  it("counts IV over HV and names the next report", () => {
    const rows = [
      row("NVDA", { iv30: 0.5, hv30: 0.4 }, { next_report: "2027-01-28", days_to_report: 36 }),
      row("KO", { iv30: 0.2, hv30: 0.25 }, { next_report: "2027-02-10", days_to_report: 49 }),
      row("SPY", { iv30: 0.15, hv30: 0.12 }),
    ];
    expect(text(screenerSentence(screen(rows)))).toBe("IV30 is above HV30 for 2 of 3; NVDA reports next, in 36 days (Jan 28).");
  });

  it("leaves out what it can't say", () => {
    expect(text(screenerSentence(screen([row("SPY", { hv30: null })])))).toBeNull();
    expect(text(screenerSentence(screen([row("SPY")])))).toBe("IV30 is above HV30 for 1 of 1.");
  });
});
