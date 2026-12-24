import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { EarningsBlock, MacroMoves } from "../../lib/options-schemas";
import type { Analysis } from "../../lib/options-strategy";
import { PreTradeBody } from "./PreTradeCheck";

// A long 205 call bought for $2: in profit above 207.
const ANALYSIS: Analysis = {
  cost: 2, breakevens: [207], maxProfit: null, maxLoss: -2, pop: 0.42,
  priced: [{ kind: "call", side: 1, strike: 205, premium: 2 }],
};
// Five years of closes rising 0.3% a session: every 15-session move (+4.6%) ends past 207.
const RISING = Array.from({ length: 1261 }, (_, i) => 100 * 1.003 ** i);

const EARNINGS = {
  next_date: "2027-01-28", next_timing: "after_close", estimated: false, reaction_date: "2027-01-29", implied_move: 0.061,
  implied_move_usd: null, event_sigma: null, base_vol: null, method: null, refused: null, expiries: [], past: [], past_mean_abs: null,
} as unknown as EarningsBlock;

const MOVES: MacroMoves = {
  symbol: "SPY", quoted_at: "2026-12-23T21:00:00Z", spot: 734.44, calendar_through: "2027-12-31", unavailable: null,
  events: [
    { day: "2027-01-08", kinds: ["jobs"], label: "Jobs report", implied_move: 0.0072, event_sigma: null, base_vol: 0.112, method: "before_and_after", refused: null, expiries: [] },
    { day: "2027-01-13", kinds: ["cpi"], label: "CPI", implied_move: null, event_sigma: null, base_vol: null, method: null, refused: "the listed expiries don't separate it from the jobs report on Jan 8", expiries: [] },
    { day: "2027-01-27", kinds: ["fomc"], label: "FOMC decision", implied_move: 0.011, event_sigma: null, base_vol: 0.118, method: "before_and_after", refused: null, expiries: [] },
  ],
};

const base = { symbol: "NVDA", expiry: "2027-01-15", analysis: ANALYSIS, basis: "mid" as const, spot: 200, sessions: 15 };

describe("PreTradeBody", () => {
  it("sets the chance the options price beside how often past moves ended in profit", () => {
    render(<PreTradeBody {...base} closes={RISING} scheduled={{ kind: "report", earnings: EARNINGS }} />);
    const odds = screen.getByTestId("position-odds");
    expect(odds).toHaveTextContent("Chance of profit at Jan 15, at mid prices");
    expect(within(screen.getByTestId("position-odds-market")).getByText("42%")).toBeInTheDocument();
    expect(within(screen.getByTestId("position-odds-history")).getByText("100%")).toBeInTheDocument();
    expect(screen.getByTestId("pretrade-history")).toHaveTextContent(
      "Over the last 5 years, NVDA's moves across 15 sessions would have left it in profit 100% of the time (1,246 windows): past moves, not a forecast.",
    );
  });

  it("names the prices it's at", () => {
    render(<PreTradeBody {...base} basis="natural" closes={RISING} scheduled={{ kind: "report", earnings: EARNINGS }} />);
    expect(screen.getByTestId("position-odds")).toHaveTextContent("at the natural price");
  });

  it("says when the price history isn't there", () => {
    render(<PreTradeBody {...base} closes={null} scheduled={{ kind: "report", earnings: EARNINGS }} />);
    expect(screen.getByTestId("position-odds-history")).toHaveTextContent("needs the stock's price history");
    expect(screen.queryByTestId("pretrade-history")).toBeNull();
  });

  it("names a report before the expiry, or the next one after it", () => {
    const { unmount } = render(<PreTradeBody {...base} expiry="2027-02-19" closes={RISING} scheduled={{ kind: "report", earnings: EARNINGS }} />);
    expect(screen.getByTestId("pretrade-report")).toHaveTextContent("NVDA reports on Jan 28, before this expiry: options imply a ±6.1% move for it.");
    unmount();
    render(<PreTradeBody {...base} closes={RISING} scheduled={{ kind: "report", earnings: EARNINGS }} />);
    expect(screen.getByTestId("pretrade-report")).toHaveTextContent("NVDA's next report, on Jan 28, comes after this expiry.");
  });

  it("lists a fund's macro events before the expiry with the moves priced for them", () => {
    render(<PreTradeBody {...base} symbol="SPY" expiry="2027-01-15" closes={RISING} scheduled={{ kind: "macro", moves: MOVES, failed: false }} />);
    const rows = screen.getAllByTestId("pretrade-event");
    expect(rows).toHaveLength(2); // Jan 27 is after the expiry
    expect(rows[0]).toHaveTextContent("Jobs report");
    expect(rows[0]).toHaveTextContent("Fri, Jan 8");
    expect(rows[0]).toHaveTextContent("±0.72%");
    expect(rows[1]).toHaveTextContent("not priced apart");
    expect(screen.queryByTestId("pretrade-macro-note")).toBeNull();
  });

  it("says when no macro event comes before the expiry", () => {
    render(<PreTradeBody {...base} symbol="SPY" expiry="2027-01-07" closes={RISING} scheduled={{ kind: "macro", moves: MOVES, failed: false }} />);
    expect(screen.queryByTestId("pretrade-event")).toBeNull();
    expect(screen.getByTestId("pretrade-macro-note")).toHaveTextContent("No CPI release, jobs report or FOMC decision before this expiry.");
  });

  it("says while the macro moves are read, and when they couldn't be", () => {
    const { unmount } = render(<PreTradeBody {...base} symbol="SPY" closes={RISING} scheduled={{ kind: "macro", moves: null, failed: false }} />);
    expect(screen.getByTestId("pretrade-macro-note")).toHaveTextContent("Reading CPI, the jobs report and the Fed's days…");
    unmount();
    render(<PreTradeBody {...base} symbol="SPY" closes={RISING} scheduled={{ kind: "macro", moves: null, failed: true }} />);
    expect(screen.getByTestId("pretrade-macro-note")).toHaveTextContent("The macro events couldn't be read");
  });
});
