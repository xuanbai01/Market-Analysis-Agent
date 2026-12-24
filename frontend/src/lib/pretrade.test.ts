import { describe, expect, it } from "vitest";

import type { EarningsBlock, MacroEventMove, MacroMoves } from "./options-schemas";
import type { Sentence } from "./options-text";
import { macroBefore, macroNote, pastMovesFor, reportSentence } from "./pretrade";

const text = (s: Sentence | null) => (s === null ? null : s.map((p) => (typeof p === "string" ? p : `**${p.strong}**`)).join(""));

function event(day: string, label: string, move: number | null, refused: string | null = null): MacroEventMove {
  return {
    day, kinds: ["cpi"], label, implied_move: move, event_sigma: null, base_vol: 0.1125,
    method: move === null ? null : "before_and_after", refused, expiries: [],
  };
}

function moves(events: MacroEventMove[], quotedAt = "2026-12-23T21:00:00Z", through = "2027-12-31"): MacroMoves {
  return { symbol: "SPY", quoted_at: quotedAt, spot: 734.44, events, calendar_through: through, unavailable: null };
}

const JANUARY = [event("2027-01-08", "Jobs report", 0.0072), event("2027-01-13", "CPI", 0.0087), event("2027-01-27", "FOMC decision", 0.011)];

describe("macroBefore", () => {
  it("keeps the events through the expiry's day: an 8:30 release and a 2 pm decision come before its close", () => {
    const before = macroBefore(moves(JANUARY), "2027-01-13");
    expect(before.events.map((e) => e.day)).toEqual(["2027-01-08", "2027-01-13"]);
    expect(before.shortOf).toBeNull();
  });

  it("says where the calendar stops when the expiry is past its 60 days", () => {
    // Quoted on Dec 23: the window runs to Feb 21.
    expect(macroBefore(moves(JANUARY), "2027-02-19").shortOf).toBeNull();
    expect(macroBefore(moves(JANUARY), "2027-03-19")).toEqual({ events: JANUARY, shortOf: "2027-02-21" });
  });

  it("counts the 60 days from New York's date, not UTC's", () => {
    // 11 pm in New York on Dec 23 is Dec 24 in UTC: the window still ends on Feb 21.
    const late = moves(JANUARY, "2026-12-24T04:00:00Z");
    expect(macroBefore(late, "2027-02-21").shortOf).toBeNull();
    expect(macroBefore(late, "2027-02-22").shortOf).toBe("2027-02-21");
  });

  it("stops at the sixth event, the most the server prices", () => {
    const six = [...JANUARY, event("2027-02-05", "Jobs report", 0.007), event("2027-02-10", "CPI", 0.008), event("2027-02-11", "FOMC decision", 0.01)];
    expect(macroBefore(moves(six), "2027-02-11").shortOf).toBeNull();
    expect(macroBefore(moves(six), "2027-02-19").shortOf).toBe("2027-02-11");
  });

  it("stops where the schedules kept in code end", () => {
    const late = moves([], "2027-12-10T21:00:00Z", "2027-12-31");
    expect(macroBefore(late, "2028-01-21").shortOf).toBe("2027-12-31");
  });
});

describe("macroNote", () => {
  it("says when nothing is scheduled before the expiry", () => {
    expect(text(macroNote({ events: [], shortOf: null }))).toBe("No CPI release, jobs report or FOMC decision before this expiry.");
  });

  it("says when the calendar stops short of the expiry", () => {
    expect(text(macroNote({ events: [], shortOf: "2027-02-21" }))).toBe(
      "No CPI release, jobs report or FOMC decision through **Feb 21**, as far as the calendar here reaches; this expiry is later.",
    );
    expect(text(macroNote({ events: JANUARY, shortOf: "2027-02-21" }))).toBe(
      "The calendar here reaches **Feb 21**, short of this expiry: there may be more.",
    );
  });

  it("says nothing more when the events listed are all there are", () => {
    expect(macroNote({ events: JANUARY, shortOf: null })).toBeNull();
  });
});

const EARNINGS = {
  next_date: "2027-01-28", next_timing: "after_close", estimated: false, reaction_date: "2027-01-29", implied_move: 0.061,
  implied_move_usd: null, event_sigma: null, base_vol: null, method: null, refused: null, expiries: [], past: [], past_mean_abs: null,
} as unknown as EarningsBlock;

describe("reportSentence", () => {
  it("names a report that comes before the expiry, with its implied move", () => {
    expect(text(reportSentence("NVDA", EARNINGS, "2027-02-19"))).toBe(
      "NVDA reports on **Jan 28**, before this expiry: options imply a **±6.1%** move for it.",
    );
  });

  it("says when the next report comes after the expiry", () => {
    expect(text(reportSentence("NVDA", EARNINGS, "2027-01-22"))).toBe("NVDA's next report, on **Jan 28**, comes after this expiry.");
  });

  it("says when the report is after the close on the expiry's own day", () => {
    // The market trades on it the day after, once the options have expired.
    expect(text(reportSentence("NVDA", EARNINGS, "2027-01-28"))).toBe(
      "NVDA reports on **Jan 28** after the close, once this expiry's options have expired.",
    );
  });

  it("says when no report date is known", () => {
    expect(text(reportSentence("NVDA", { ...EARNINGS, next_date: null, reaction_date: null }, "2027-02-19"))).toBe(
      "No report date is known for NVDA.",
    );
  });
});

describe("pastMovesFor", () => {
  const RISING = Array.from({ length: 40 }, (_, i) => 100 * 1.01 ** i); // every 5-session move is +5.1%

  it("tells whether each past move would have left the strategy in profit at expiry", () => {
    const call = (strike: number) => [{ kind: "call" as const, side: 1 as const, strike, premium: 2 }];
    expect(pastMovesFor(call(205), RISING, 5, 200)?.share).toBe(1); // 210.2 is past the 207 breakeven
    expect(pastMovesFor(call(210), RISING, 5, 200)?.share).toBe(0); // short of 212
  });
});
