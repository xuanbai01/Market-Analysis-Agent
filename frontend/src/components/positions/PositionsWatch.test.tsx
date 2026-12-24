import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { WatchItem } from "../../lib/positions-watch";
import { PositionsWatchBody } from "./PositionsWatch";

const SHORT: WatchItem = { kind: "short", side: "call", strike: 175, expiry: "2026-12-11", distance: 0.072, sigmas: 0.46 };
const TESTED: WatchItem = { kind: "tested", side: "put", strike: 170, expiry: "2026-12-11", distance: -0.04 };
const REPORT: WatchItem = { kind: "report", date: "2026-11-19", expiry: "2026-12-11", move: 0.071 };

describe("PositionsWatchBody", () => {
  it("lists each holding worth a look with why, linking to its card", () => {
    render(
      <PositionsWatchBody
        entries={[
          { underlying: "NVDA", items: [SHORT, REPORT], missing: [] },
          { underlying: "AMD", items: [TESTED], missing: [] },
          { underlying: "SPY", items: [], missing: [] },
        ]}
        reading={false}
        beyond={0}
      />,
    );
    const rows = screen.getAllByTestId("positions-watch-row");
    expect(rows).toHaveLength(2); // SPY has nothing near
    expect(within(rows[0]).getByRole("link", { name: "AMD" })).toHaveAttribute("href", "#position-AMD"); // in the money first
    expect(rows[0]).toHaveTextContent("short $170 put in the money, the price 4.0% below it");
    expect(rows[1]).toHaveTextContent("short $175 call 7.2% above, 0.5σ by Dec 11");
    expect(rows[1]).toHaveTextContent("reports Nov 19, before Dec 11 (±7.1%)");
  });

  it("says when nothing is near", () => {
    render(<PositionsWatchBody entries={[{ underlying: "SPY", items: [], missing: [] }]} reading={false} beyond={0} />);
    expect(screen.queryByTestId("positions-watch-row")).toBeNull();
    expect(screen.getByTestId("positions-watch-none")).toHaveTextContent(
      "Nothing near: no short strike within a one-sigma move by its expiry, no wall within a day's move, no report before an expiry.",
    );
  });

  it("names what it couldn't read, what it's still reading, and the holdings past the first 10", () => {
    render(
      <PositionsWatchBody
        entries={[
          { underlying: "NVDA", items: [SHORT, REPORT], missing: ["chain"] },
          { underlying: "SPY", items: [], missing: ["report", "price"] },
          { underlying: "AMD", items: [], missing: ["price"] },
        ]}
        reading
        beyond={3}
      />,
    );
    const notes = screen.getByTestId("positions-watch-notes");
    expect(notes).toHaveTextContent("Reading the walls and reports…");
    expect(notes).toHaveTextContent("No walls or report for SPY: its option data couldn't be read.");
    // Its report was read: only the walls are missing.
    expect(notes).toHaveTextContent("No walls for NVDA: its chain couldn't be read.");
    expect(notes).toHaveTextContent("No price for AMD to judge it by.");
    expect(notes).toHaveTextContent("No price for SPY to judge it by."); // its report failed, and no live mark either
    expect(notes).toHaveTextContent("Walls and reports are read for the first 10 holdings; the other 3 are judged by their short strikes only.");
  });
});
