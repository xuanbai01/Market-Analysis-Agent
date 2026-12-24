import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type MacroMoves, MacroMovesSchema } from "../../lib/options-schemas";
import { MacroEventsBody } from "./MacroEventsPanel";

const MOVES: MacroMoves = MacroMovesSchema.parse({
  symbol: "SPY",
  quoted_at: "2026-12-23T16:00:00-05:00",
  spot: 734.44,
  calendar_through: "2027-12-31",
  unavailable: null,
  events: [
    { day: "2027-01-08", kinds: ["jobs"], label: "Jobs report", implied_move: 0.0072, event_sigma: 0.009, base_vol: 0.112, method: "before_and_after", refused: null, expiries: ["2026-12-31", "2027-01-08"] },
    { day: "2027-01-27", kinds: ["fomc"], label: "FOMC decision", implied_move: 0.011, event_sigma: 0.0138, base_vol: 0.118, method: "before_and_after", refused: null, expiries: ["2027-01-22", "2027-01-29"] },
    { day: "2027-02-05", kinds: ["jobs"], label: "Jobs report", implied_move: null, event_sigma: null, base_vol: null, method: null, refused: "the listed expiries don't separate it from the CPI release on Feb 11", expiries: [] },
  ],
});

describe("MacroEventsBody", () => {
  it("draws each event's priced move against a normal day's, in dollars too", () => {
    render(<MacroEventsBody moves={MOVES} />);
    const rows = screen.getAllByTestId("macro-event");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText("FOMC decision")).toBeInTheDocument();
    expect(within(rows[1]).getByRole("img", { name: /^FOMC decision on Jan 27: ±1\.10% against ±0\.\d\d% on a normal day$/ })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("±$8.08"); // 1.10% of $734.44
    expect(rows[1]).toHaveTextContent("Wed, Jan 27");
  });

  it("says why an event has no move", () => {
    render(<MacroEventsBody moves={MOVES} />);
    expect(screen.getAllByTestId("macro-event")[2]).toHaveTextContent("the listed expiries don't separate it from the CPI release on Feb 11");
  });

  it("says when Yahoo's expiries couldn't be read, once", () => {
    render(<MacroEventsBody moves={{ ...MOVES, unavailable: "Yahoo didn't answer for the expiries around the events; try again in a few minutes" }} />);
    expect(screen.getByTestId("macro-unavailable")).toHaveTextContent("try again in a few minutes");
  });

  it("names how far the calendar reaches, and what's in it", () => {
    render(<MacroEventsBody moves={MOVES} />);
    expect(screen.getByTestId("macro-calendar")).toHaveTextContent("BLS's and the Fed's published schedules, through Dec 31, 2027");
  });

  it("says when the window holds no event", () => {
    render(<MacroEventsBody moves={{ ...MOVES, events: [] }} />);
    expect(screen.getByTestId("macro-none")).toHaveTextContent(/no CPI release, jobs report or FOMC decision in the next 60 days/i);
  });
});
