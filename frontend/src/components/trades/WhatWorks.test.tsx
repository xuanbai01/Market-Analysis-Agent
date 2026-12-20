import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { JournalLeg, JournalPosition } from "../../lib/owner-schemas";
import { WhatWorks } from "./WhatWorks";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const call = (expiry: string): JournalLeg => ({ symbol: "NVDA  260320C00100000", kind: "call", expiry, strike: 100, quantity: 1, closed: 1 });

const position = (id: string, realized: number | null, over: Partial<JournalPosition> = {}): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [call("2026-03-20")],
  opened_at: "2026-03-16T14:00:00+00:00", opened_on: "2026-03-16", closed_at: "2026-03-18T16:00:00+00:00", closed_on: "2026-03-18",
  days_held: 2, status: "closed", ended_by: "closed", origin: null, origin_position: null, open_cash: -300, close_cash: null,
  fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

const verticals = Array.from({ length: 5 }, (_, i) => position(`v${i}`, i < 3 ? 200 : -50, { structure: "call vertical, debit" }));
const HISTORY = [
  ...verticals, // +500 over 5, 3 won
  position("c1", -400, { legs: [call("2026-06-19")] }), // long call, 95 days out
  position("p1", 100, { structure: "long put", underlying: "SPY" }),
];

const rows = () => screen.getAllByTestId("group-row");

describe("WhatWorks", () => {
  it("groups the closed positions by structure first, best total first", () => {
    render(<WhatWorks positions={HISTORY} />);
    expect(rows().map((r) => within(r).getByTestId("group-label").textContent)).toEqual(["call vertical, debit", "long put", "long call"]);
    const [top] = rows();
    expect(top).toHaveTextContent("5");
    expect(top).toHaveTextContent("60%");
    expect(top).toHaveTextContent("+$500");
    expect(top).toHaveTextContent("+$100"); // the average
  });

  it("draws each group's total from a middle line, the largest to the edge", () => {
    render(<WhatWorks positions={HISTORY} />);
    const bars = screen.getAllByTestId("group-bar");
    expect(bars.map((b) => b.getAttribute("data-sign"))).toEqual(["gain", "gain", "loss"]);
    expect(bars.map((b) => parseFloat(b.style.width))).toEqual([50, 10, 40]); // of the cell: +500, +100, −400 against 500
    // The figure beside it says the same, so screen readers skip the bar (#157's review).
    expect(bars.every((b) => b.closest('[aria-hidden="true"]') !== null)).toBe(true);
  });

  it("marks a group of fewer than 5 positions as a small sample", () => {
    render(<WhatWorks positions={HISTORY} />);
    const [verticalsRow, putRow] = rows();
    expect(within(verticalsRow).queryByText("small sample")).toBeNull();
    expect(within(putRow).getByText("small sample")).toBeInTheDocument();
  });

  it("names the groups that made the most and the least", () => {
    render(<WhatWorks positions={HISTORY} />);
    expect(screen.getByTestId("what-works-sentence")).toHaveTextContent("Only call vertical, debit has 5 positions or more: +$500 over 5 (60% won).");
  });

  it("switches to another grouping", () => {
    render(<WhatWorks positions={HISTORY} />);
    fireEvent.click(screen.getByRole("tab", { name: "Days to expiry" }));
    expect(screen.getByRole("tab", { name: "Days to expiry" })).toHaveAttribute("aria-selected", "true");
    expect(rows().map((r) => within(r).getByTestId("group-label").textContent)).toEqual(["1–7 days", "over 90 days"]);
  });

  it("offers the ticker grouping only across tickers, and falls back when it goes", () => {
    const { rerender } = render(<WhatWorks positions={HISTORY} />);
    fireEvent.click(screen.getByRole("tab", { name: "Ticker" }));
    expect(rows().map((r) => within(r).getByTestId("group-label").textContent)).toEqual(["NVDA", "SPY"]);
    rerender(<WhatWorks positions={HISTORY.filter((p) => p.underlying === "NVDA")} />); // the filter picked NVDA
    expect(screen.queryByRole("tab", { name: "Ticker" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Structure" })).toHaveAttribute("aria-selected", "true");
  });

  it("draws nothing before a position closes in full", () => {
    const { container } = render(<WhatWorks positions={[position("open", null, { status: "open", closed_at: null, closed_on: null })]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
