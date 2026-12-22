import { describe, expect, it } from "vitest";

import type { EarningsBlock } from "./options-schemas";
import { type PositionGroup, PositionGroupSchema, type PositionLeg, PositionLegSchema } from "./owner-schemas";
import {
  ageLabel,
  asSentence,
  daysLeft,
  daysLeftLabel,
  earningsBefore,
  legChip,
  pnlGap,
  portfolioTotals,
  quoteAge,
  scenarioCaption,
} from "./positions-glance";

const quote = (mark: number, extra: object = {}) => ({
  bid: null, ask: null, mark, iv: null, delta: null, gamma: null, theta: null, vega: null, updated_at: "2026-11-16T15:00:00Z", ...extra,
});

function leg(over: Partial<PositionLeg> & Pick<PositionLeg, "kind" | "quantity">): PositionLeg {
  return PositionLegSchema.parse({
    account: 1, symbol: "X", multiplier: over.kind === "stock" ? 1 : 100, average_open: null, expiry: null, strike: null, ...over,
  });
}

function group(underlying: string, legs: PositionLeg[], mark: number | null = 100): PositionGroup {
  return PositionGroupSchema.parse({ underlying, symbol: underlying, quote: mark === null ? null : quote(mark), legs });
}

describe("legChip", () => {
  it("writes shares and contracts short and signed", () => {
    expect(legChip(leg({ kind: "stock", quantity: 100 }))).toBe("+100 sh");
    expect(legChip(leg({ kind: "stock", quantity: -50 }))).toBe("−50 sh");
    expect(legChip(leg({ kind: "call", quantity: -1, expiry: "2027-01-15", strike: 175 }))).toBe("−1 Jan 15 $175 C");
    expect(legChip(leg({ kind: "put", quantity: 2, expiry: "2027-01-15", strike: 640.5 }))).toBe("+2 Jan 15 $640.5 P");
  });

  it("marks an adjusted contract", () => {
    expect(legChip(leg({ kind: "call", quantity: 1, expiry: "2027-01-15", strike: 50, adjusted: true }))).toBe("+1 Jan 15 $50 C adj");
  });
});

describe("daysLeftLabel", () => {
  it("counts the days to expiry", () => {
    expect(daysLeftLabel(0)).toBe("expires today");
    expect(daysLeftLabel(1)).toBe("1 day left");
    expect(daysLeftLabel(25)).toBe("25 days left");
  });
});

describe("ageLabel and quoteAge", () => {
  const now = new Date("2026-11-16T15:00:30Z");

  it("writes an age in seconds, minutes or hours", () => {
    expect(ageLabel("2026-11-16T15:00:26Z", now)).toBe("4s");
    expect(ageLabel("2026-11-16T14:55:30Z", now)).toBe("5m");
    expect(ageLabel("2026-11-16T12:00:30Z", now)).toBe("3h");
    expect(ageLabel(null, now)).toBe("no time");
    expect(ageLabel("not a time", now)).toBe("no time");
  });

  it("counts a quote with a garbled time as having none", () => {
    const legs = [
      leg({ kind: "stock", quantity: 100, quote: quote(10, { updated_at: "2026-11-16T15:00:26Z" }) }),
      leg({ kind: "call", quantity: -1, quote: quote(1, { updated_at: "garbled" }) }),
    ];
    expect(quoteAge(legs, now)).toEqual({ label: "quotes 4s old", missing: true });
  });

  it("gives the oldest quote's age, and says when a leg has none", () => {
    const legs = [
      leg({ kind: "stock", quantity: 100, quote: quote(10, { updated_at: "2026-11-16T15:00:26Z" }) }),
      leg({ kind: "call", quantity: -1, quote: quote(1, { updated_at: "2026-11-16T15:00:00Z" }) }),
    ];
    expect(quoteAge(legs, now)).toEqual({ label: "quotes 30s old", missing: false });
    expect(quoteAge([...legs, leg({ kind: "put", quantity: 1 })], now)).toEqual({ label: "quotes 30s old", missing: true });
    expect(quoteAge([leg({ kind: "put", quantity: 1 })], now)).toEqual({ label: "no quotes", missing: true });
  });
});

describe("daysLeft", () => {
  it("counts whole days to the expiry's close, as the card and the row both show", () => {
    const legs = [leg({ kind: "call", quantity: 1, expiry: "2026-12-11", strike: 175, expires_at: "2026-12-11T21:00:00Z" })];
    expect(daysLeft("2026-12-11", new Date("2026-11-16T15:00:10Z"), legs)).toBe(25);
    expect(daysLeft("2026-12-11", new Date("2026-12-12T15:00:00Z"), legs)).toBe(0);
  });
});

describe("pnlGap", () => {
  it("says why a holding has no P&L", () => {
    expect(pnlGap(group("AMD", [leg({ kind: "stock", quantity: 10 })], 100))).toBe("no open price");
    expect(pnlGap(group("AMD", [leg({ kind: "stock", quantity: 10, average_open: 90 })], null))).toBe("no live mark");
    expect(pnlGap(group("AMD", [leg({ kind: "stock", quantity: 10, average_open: 90 })], 100))).toBeNull();
  });
});

describe("scenarioCaption", () => {
  it("names only what moved", () => {
    expect(scenarioCaption("NVDA", { move: 0, ivShift: 0, days: 0 })).toBe("today, at today's IVs");
    expect(scenarioCaption("NVDA", { move: 0.05, ivShift: -0.02, days: 3 })).toBe("NVDA +5% · IV −2 pts · in 3 days");
    expect(scenarioCaption("NVDA", { move: -0.1, ivShift: 0, days: 1 })).toBe("NVDA −10% · in 1 day");
  });
});

describe("earningsBefore", () => {
  const block = (over: Partial<EarningsBlock>): EarningsBlock => ({
    next_date: null, reaction_date: null, implied_move: null, refused: null, past_mean_abs: null, past: [], ...over,
  }) as EarningsBlock;

  it("gives the report when the first session that trades on it is by the expiry", () => {
    expect(earningsBefore(block({ next_date: "2027-01-10", reaction_date: "2027-01-11", implied_move: 0.062 }), "2027-01-15")).toEqual({
      date: "2027-01-10",
      move: 0.062,
    });
  });

  it("gives nothing for a report the expiry closes before", () => {
    expect(earningsBefore(block({ next_date: "2027-01-15", reaction_date: "2027-01-16" }), "2027-01-15")).toBeNull();
    expect(earningsBefore(block({}), "2027-01-15")).toBeNull();
    expect(earningsBefore(null, "2027-01-15")).toBeNull();
    expect(earningsBefore(block({ next_date: "2027-01-10" }), null)).toBeNull();
  });
});

describe("portfolioTotals", () => {
  const nvda = group("NVDA", [
    leg({ kind: "stock", quantity: 100, average_open: 150, quote: quote(160) }),
    leg({ kind: "call", quantity: -1, average_open: 4, expiry: "2027-01-15", strike: 175, quote: quote(3, { delta: 0.3, theta: -0.1, vega: 0.2 }) }),
  ], 160);
  const spy = group("SPY", [
    leg({ kind: "put", quantity: 2, average_open: 6, expiry: "2027-01-15", strike: 640, quote: quote(5, { delta: -0.25, theta: -0.13, vega: 0.6 }) }),
  ], 670);

  it("adds up the value, the P&L since opened and the Greeks", () => {
    const t = portfolioTotals([nvda, spy]);
    expect(t.value.value).toBeCloseTo(16_000 - 300 + 1_000);
    expect(t.pnl.value).toBeCloseTo(1_000 + 100 - 200);
    expect(t.theta.value).toBeCloseTo(-0.1 * -100 + -0.13 * 200);
    expect(t.value.without).toEqual([]);
  });

  it("totals what it can and names a holding with no live figure", () => {
    const unquoted = group("AMD", [leg({ kind: "stock", quantity: 10, average_open: 100 })], null);
    const t = portfolioTotals([nvda, unquoted]);
    expect(t.value.without).toEqual(["AMD"]);
    expect(t.pnl.without).toEqual(["AMD"]);
    expect(t.delta.without).toEqual(["AMD"]);
    expect(t.value.value).toBeCloseTo(16_000 - 300);
  });

  it("has no total when no holding has the figure", () => {
    const unquoted = group("AMD", [leg({ kind: "stock", quantity: 10, average_open: 100 })], null);
    expect(portfolioTotals([unquoted]).value.value).toBeNull();
  });
});

describe("asSentence", () => {
  it("keeps a message as written, ending in a full stop", () => {
    expect(asSentence("No options for this ticker.")).toBe("No options for this ticker.");
    expect(asSentence("  Yahoo isn't answering  ")).toBe("Yahoo isn't answering.");
    expect(asSentence("NVDA has no listed options!")).toBe("NVDA has no listed options!");
  });

  it("says there was no answer when there's nothing to say", () => {
    expect(asSentence("")).toBe("There was no answer.");
    expect(asSentence(" . ")).toBe("There was no answer.");
  });
});
