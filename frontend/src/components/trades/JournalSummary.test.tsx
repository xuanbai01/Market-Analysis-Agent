import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { JournalPosition, TradeJournal } from "../../lib/owner-schemas";
import { JournalSummary } from "./JournalSummary";

const position = (id: string, realized: number | null, status: JournalPosition["status"] = "closed"): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [], opened_at: "2026-11-02T15:00:00+00:00",
  closed_at: status === "closed" ? "2026-11-04T15:00:00+00:00" : null, opened_on: "2026-11-02",
  closed_on: status === "closed" ? "2026-11-04" : null, days_held: status === "closed" ? 2 : null, status,
  ended_by: status === "open" ? null : "closed", origin: null, origin_position: null, open_cash: -300, close_cash: null,
  fees: 1, realized, rolled_from: null, rolled_to: null, note: null, transactions: [],
});

const journal = (totals: Partial<TradeJournal["totals"]>, positions: JournalPosition[]): TradeJournal => ({
  positions, months: [], underlyings: [], unmatched: [],
  totals: { realized: 0, closed: 0, profitable: 0, partly: 0, unpriced: 0, average_days: null, fees: 0, ...totals },
});

const width = (el: HTMLElement) => parseFloat(el.style.width);

describe("JournalSummary", () => {
  it("shows what closed as four tiles: realized, the win rate, the fees, the days held", () => {
    const positions = [position("a", 900), position("b", -150), position("c", -76), position("d", null, "open")];
    render(<JournalSummary journal={journal({ realized: 674, closed: 3, profitable: 1, average_days: 4.2, fees: 26 }, positions)} picked={false} />);
    const realized = screen.getByTestId("summary-realized");
    expect(realized).toHaveTextContent("Realized");
    expect(realized).toHaveTextContent("+$674");
    expect(realized).toHaveTextContent("3 positions closed");
    expect(within(realized).getByTestId("summary-value")).toHaveClass("text-strata-pos");
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("33%");
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("1 at a profit, 2 at a loss");
    expect(screen.getByTestId("summary-fees")).toHaveTextContent("$26");
    expect(screen.getByTestId("summary-fees")).toHaveTextContent("4% of the $700 made before fees");
    expect(screen.getByTestId("summary-held")).toHaveTextContent("4.2 days");
    expect(screen.queryByText(/All underlyings/)).toBeNull();
  });

  it("splits the win-rate bar by count, profits first", () => {
    const positions = [position("a", 50), position("b", -10), position("c", -20), position("d", 0)];
    render(<JournalSummary journal={journal({ realized: 20, closed: 4, profitable: 1, average_days: 2, fees: 4 }, positions)} picked={false} />);
    const parts = within(screen.getByTestId("summary-win-rate")).getAllByTestId("split-part");
    expect(parts.map((p) => p.getAttribute("data-part"))).toEqual(["won", "lost", "even"]);
    expect(parts.map(width)).toEqual([25, 50, 25]);
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("1 at a profit, 2 at a loss, 1 even");
  });

  it("splits what the closed positions made into what was kept and what went to fees", () => {
    render(<JournalSummary journal={journal({ realized: 750, closed: 1, profitable: 1, average_days: 2, fees: 250 }, [position("a", 750)])} picked={false} />);
    const parts = within(screen.getByTestId("summary-fees")).getAllByTestId("split-part");
    expect(parts.map((p) => p.getAttribute("data-part"))).toEqual(["kept", "fees"]);
    expect(parts.map(width)).toEqual([75, 25]);
  });

  it("draws no fee share when fees came on top of a loss", () => {
    render(<JournalSummary journal={journal({ realized: -540, closed: 1, average_days: 2, fees: 40 }, [position("a", -540)])} picked={false} />);
    expect(within(screen.getByTestId("summary-fees")).queryAllByTestId("split-part")).toHaveLength(0);
    expect(screen.getByTestId("summary-fees")).toHaveTextContent("on top of a −$500 loss before fees");
    expect(within(screen.getByTestId("summary-realized")).getByTestId("summary-value")).toHaveClass("text-strata-neg");
  });

  it("says the tiles cover every underlying when one is picked", () => {
    render(<JournalSummary journal={journal({ realized: 10, closed: 1, profitable: 1, average_days: 2, fees: 1 }, [position("a", 10)])} picked />);
    expect(screen.getByText("All underlyings")).toBeInTheDocument();
  });

  it("names what closed without a computed P&L", () => {
    render(<JournalSummary journal={journal({ realized: 10, closed: 1, profitable: 1, unpriced: 2, average_days: 2, fees: 1 }, [position("a", 10)])} picked={false} />);
    expect(screen.getByTestId("summary-note")).toHaveTextContent("2 more closed without a computed P&L.");
  });

  it("says nothing closed yet, with no tiles", () => {
    render(<JournalSummary journal={journal({}, [position("a", null, "open")])} picked={false} />);
    expect(screen.getByTestId("journal-summary")).toHaveTextContent("Nothing closed yet.");
    expect(screen.queryByTestId("summary-realized")).toBeNull();
  });
});
