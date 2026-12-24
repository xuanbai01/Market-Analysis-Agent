import { describe, expect, it } from "vitest";

import { RAW_OPTIONS_REPORT } from "../components/options/fixture";
import { type OptionsReport, OptionsReportSchema } from "./options-schemas";
import { INDEX_CARDS, dayChange, ivGapSentence } from "./today-text";

const REPORT = OptionsReportSchema.parse(RAW_OPTIONS_REPORT);
const text = (sentence: ReturnType<typeof ivGapSentence>) =>
  sentence?.map((s) => (typeof s === "string" ? s : s.strong)).join("") ?? null;

function report(overrides: Partial<OptionsReport>): OptionsReport {
  return { ...REPORT, ...overrides };
}

describe("the index cards", () => {
  it("are SPY, QQQ and IWM, each with the index it tracks", () => {
    expect(INDEX_CARDS.map((c) => `${c.symbol} ${c.tracks}`)).toEqual(["SPY S&P 500", "QQQ Nasdaq 100", "IWM Russell 2000"]);
  });
});

describe("dayChange", () => {
  it("is the price against the previous session's close, named for the session at a close", () => {
    // The fixture's quotes are Friday Nov 13's close.
    expect(dayChange(report({ spot: 101.5, previous_close: 100 }))).toEqual({ text: "+1.50%", direction: "up", when: "on Nov 13" });
  });

  it("is today's during a session", () => {
    const live = report({ spot: 99, previous_close: 100, at_close: false, quoted_at: "2026-11-16T11:15:00-05:00" });
    expect(dayChange(live)).toEqual({ text: "−1.00%", direction: "down", when: "today" });
  });

  it("names the session in New York, not the reader's time zone", () => {
    // 21:00 New York is Saturday in UTC: still Friday's close.
    const late = report({ spot: 101, previous_close: 100, quoted_at: "2026-11-13T21:00:00-05:00" });
    expect(dayChange(late)?.when).toBe("on Nov 13");
  });

  it("carries no sign when the change rounds to nothing", () => {
    expect(dayChange(report({ spot: 99.999, previous_close: 100 }))).toEqual({ text: "0.00%", direction: "flat", when: "on Nov 13" });
  });

  it("is nothing without both prices", () => {
    expect(dayChange(report({ previous_close: null }))).toBeNull();
    expect(dayChange(report({ spot: null, previous_close: 100 }))).toBeNull();
  });
});

describe("ivGapSentence", () => {
  it("says how far 30-day IV sits from what the ETF moved", () => {
    expect(text(ivGapSentence(report({ symbol: "SPY", iv30: 0.142, rv20: 0.118 })))).toBe(
      "30-day IV is 2.4 points above the 11.8% SPY moved over 20 sessions: options price more movement than it has had.",
    );
    expect(text(ivGapSentence(report({ symbol: "QQQ", iv30: 0.18, rv20: 0.25 })))).toBe(
      "30-day IV is 7.0 points below the 25.0% QQQ moved over 20 sessions: options price less movement than it has had.",
    );
  });

  it("calls a gap under half a point level", () => {
    expect(text(ivGapSentence(report({ symbol: "IWM", iv30: 0.2, rv20: 0.1981 })))).toBe(
      "30-day IV is about the 19.8% IWM moved over 20 sessions.",
    );
  });

  it("is nothing without both figures", () => {
    expect(ivGapSentence(report({ iv30: null }))).toBeNull();
    expect(ivGapSentence(report({ rv20: null }))).toBeNull();
  });
});
