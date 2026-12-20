import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { JournalPosition } from "../../lib/owner-schemas";
import { Habits } from "./Habits";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const position = (
  id: string, realized: number | null, opened: string, closed: string, over: Partial<JournalPosition> = {},
): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [],
  opened_at: `${opened}T15:00:00+00:00`, opened_on: opened, closed_at: `${closed}T19:00:00+00:00`, closed_on: closed,
  days_held: 1, status: "closed", ended_by: "closed", origin: null, origin_position: null, open_cash: -500, close_cash: null,
  fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

const HISTORY = [
  position("A", 200, "2026-03-02", "2026-03-03", { open_cash: -400, days_held: 1, fees: 2 }),
  position("B", -300, "2026-03-04", "2026-03-08", { open_cash: -600, days_held: 4, fees: 3, ended_by: "expired" }),
  position("C", -100, "2026-03-09", "2026-03-11", { open_cash: -1000, days_held: 2, fees: 4 }),
  position("D", 500, "2026-03-12", "2026-03-13", { open_cash: -2500, days_held: 1, fees: 5 }),
  position("E", 150, "2026-03-16", "2026-03-16", { open_cash: 300, days_held: 0, fees: 2 }),
  position("F", -450, "2026-03-18", "2026-03-21", { open_cash: 200, days_held: 3, fees: 1, ended_by: "assigned" }),
];

const card = (id: string) => screen.getByTestId(id);
const bars = (id: string) => within(card(id)).queryAllByTestId("habit-bar");

describe("Habits", () => {
  it("compares how long winners and losers were held", () => {
    render(<Habits positions={HISTORY} />);
    expect(card("habit-holding")).toHaveTextContent("Losers were held longer than winners: 3 days on average, against 0.7 days.");
    expect(bars("habit-holding").map((b) => [b.getAttribute("data-row"), parseFloat(b.style.width)])).toEqual([
      ["Winners", expect.closeTo((2 / 3 / 3) * 100, 6)],
      ["Losers", 100],
    ]);
  });

  it("sets what came after a loss against what came after a win", () => {
    render(<Habits positions={HISTORY} />);
    expect(card("habit-after")).toHaveTextContent("After a loss, the next position's premium averaged $1,750 and it won 50% of the time (2 positions); after a win, $367 and 33% (3).");
    expect(bars("habit-after").map((b) => b.getAttribute("data-row"))).toEqual(["After a win", "After a loss"]);
  });

  it("draws what winners made and losers gave up from a middle line", () => {
    render(<Habits positions={HISTORY} />);
    const premium = card("habit-premium");
    expect(premium).toHaveTextContent("Debit positions that won made 35% of what they cost, on average; those that lost gave up 30%.");
    expect(premium).toHaveTextContent("Credit positions that won kept 50% of what they took in; those that lost gave back 225% of it.");
    expect(bars("habit-premium").map((b) => [b.getAttribute("data-row"), b.getAttribute("data-sign")])).toEqual([
      ["Debit, won", "gain"],
      ["Debit, lost", "loss"],
      ["Credit, won", "gain"],
      ["Credit, lost", "loss"],
    ]);
  });

  it("says how the positions ended, and what fees took by size", () => {
    render(<Habits positions={HISTORY} />);
    expect(card("habit-exits")).toHaveTextContent("4 of 6 positions were closed before expiry (+$750), 1 expired (−$300) and 1 was assigned (−$450).");
    expect(card("habit-fees")).toHaveTextContent("Fees were 0.6% of the premium on positions under $500, against 0.2% on positions of $2,000–$10,000.");
    expect(bars("habit-fees").map((b) => b.getAttribute("data-row"))).toEqual(["under $500", "$500–$2,000", "$2,000–$10,000"]);
  });

  it("leaves out a card with nothing to show", () => {
    render(<Habits positions={HISTORY.map((p) => ({ ...p, open_cash: null }))} />);
    expect(screen.queryByTestId("habit-fees")).toBeNull();
    expect(screen.queryByTestId("habit-premium")).toBeNull();
    expect(screen.getByTestId("habit-holding")).toBeInTheDocument();
  });

  it("draws nothing before a position closes in full", () => {
    const { container } = render(<Habits positions={[position("open", null, "2026-03-02", "2026-03-03", { status: "open" })]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
