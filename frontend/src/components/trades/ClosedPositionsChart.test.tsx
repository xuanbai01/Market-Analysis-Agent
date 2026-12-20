import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { JournalPosition } from "../../lib/owner-schemas";
import { ClosedPositionsChart } from "./ClosedPositionsChart";

const position = (
  id: string,
  realized: number | null,
  closed: string | null,
  over: Partial<JournalPosition> = {},
): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [], opened_at: "2026-03-01T15:00:00+00:00",
  closed_at: closed ? `${closed}T16:00:00+00:00` : null, opened_on: "2026-03-01", closed_on: closed, days_held: closed ? 2 : null,
  status: closed ? "closed" : "open", ended_by: closed ? "closed" : null, origin: null, origin_position: null, open_cash: -300,
  close_cash: null, fees: 3.5, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

// Listed out of order, as the journal lists them (newest opened first).
const POSITIONS = [
  position("c", -1310.25, "2026-03-16", { underlying: "AAPL", structure: "long put" }),
  position("a", 850, "2026-03-02"),
  position("open", null, null),
  position("b", -120.4, "2026-03-02", { closed_at: "2026-03-02T18:00:00+00:00" }),
  position("d", 1905.1, "2026-04-01"),
  position("partly", 150, null, { status: "partly_closed" }),
  position("unpriced", null, "2026-04-06"),
];

describe("ClosedPositionsChart", () => {
  it("draws each position closed in full as a bar, in the order they closed", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={600} />);
    const bars = screen.getAllByTestId("closed-bar");
    expect(bars.map((b) => b.getAttribute("data-id"))).toEqual(["a", "b", "c", "d"]);
    expect(bars.map((b) => b.getAttribute("data-sign"))).toEqual(["gain", "loss", "loss", "gain"]);
    expect(screen.getByTestId("closed-zero-line")).toBeInTheDocument();
  });

  it("runs a total through them and labels where it ends", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={600} />);
    const line = screen.getByTestId("running-total");
    expect(line.getAttribute("d")?.split(/[ML]/).filter(Boolean)).toHaveLength(4); // one point a position
    // 850 − 120.40 − 1,310.25 + 1,905.10
    expect(screen.getByTestId("running-total-label")).toHaveTextContent("+$1,324");
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "Realized P&L of 4 positions closed in full, Mar 2, 2026 to Apr 1, 2026, oldest first, and the running total, ending at +$1,324",
    );
  });

  it("marks where each month starts on the axis", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={600} />);
    const labels = screen.getAllByTestId("closed-month");
    expect(labels.map((t) => t.textContent)).toEqual(["Mar 2026", "Apr 2026"]);
    for (const t of labels) {
      expect(Number(t.getAttribute("x")) + (t.textContent ?? "").length * 6.7).toBeLessThanOrEqual(600); // never cut off
    }
  });

  it("gives the position, its figures and the total so far on hover", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={600} />);
    fireEvent.mouseEnter(screen.getAllByTestId("closed-hit")[2]);
    const tip = screen.getByTestId("closed-tooltip");
    expect(tip).toHaveTextContent("AAPL long put");
    expect(tip).toHaveTextContent("closed Mar 16, 2026");
    expect(tip).toHaveTextContent("−$1,310.25");
    expect(tip).toHaveTextContent("fees $3.50");
    expect(tip).toHaveTextContent("running total −$580.65");
  });

  it("keeps the hover box inside a narrow chart, at either end", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={260} />);
    // Each box's longest line ("+$850.00 realized · fees $3.50", "+$1,905.10 …"), at 6.7 px, plus padding.
    for (const [i, longest] of [[0, 30], [3, 32]]) {
      const boxW = longest * 6.7 + 24;
      fireEvent.mouseEnter(screen.getAllByTestId("closed-hit")[i]);
      const left = (parseFloat(screen.getByTestId("closed-tooltip").style.left) / 100) * 260;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + boxW).toBeLessThanOrEqual(260 + 0.01);
      fireEvent.mouseLeave(screen.getAllByTestId("closed-hit")[i]);
    }
  });

  it("says what it leaves out: positions only partly closed, or without a P&L", () => {
    render(<ClosedPositionsChart positions={POSITIONS} width={600} />);
    expect(screen.getByTestId("closed-left-out")).toHaveTextContent(
      "Not drawn: 1 partly closed position (its closed part is in the Realized tile) and 1 closed without a computed P&L.",
    );
  });

  it("draws nothing before a position closes in full", () => {
    const { container } = render(<ClosedPositionsChart positions={[position("open", null, null)]} width={600} />);
    expect(container).toBeEmptyDOMElement();
  });
});
