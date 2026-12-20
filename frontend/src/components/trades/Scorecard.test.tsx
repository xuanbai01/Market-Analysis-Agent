import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { JournalPosition } from "../../lib/owner-schemas";
import { Scorecard } from "./Scorecard";

// Made-up positions: the owner's figures never go into the repo (tasks/lessons.md).
const position = (id: string, realized: number | null, closed: string | null, over: Partial<JournalPosition> = {}): JournalPosition => ({
  id, account: 1, underlying: "NVDA", structure: "long call", legs: [], opened_at: "2026-03-01T15:00:00+00:00",
  closed_at: closed ? `${closed}T16:00:00+00:00` : null, opened_on: "2026-03-01", closed_on: closed, days_held: closed ? 2 : null,
  status: closed ? "closed" : "open", ended_by: closed ? "closed" : null, origin: null, origin_position: null, open_cash: -300,
  close_cash: null, fees: 2, realized, rolled_from: null, rolled_to: null, note: null, transactions: [], ...over,
});

const HISTORY = [
  position("p1", 300, "2026-03-02"),
  position("p2", -100, "2026-03-03"),
  position("p3", -150, "2026-03-05"),
  position("p4", 500, "2026-03-09", { underlying: "AAPL", structure: "call vertical, debit" }),
  position("p5", -50, "2026-03-10"),
  position("p6", -200, "2026-03-11", { underlying: "SPY", structure: "long put" }),
  position("p7", -80, "2026-03-12"),
  position("p9", 100, "2026-03-16"),
];

const width = (el: HTMLElement) => parseFloat(el.style.width);

describe("Scorecard", () => {
  it("leads with the average sizes against the win rate they need", () => {
    render(<Scorecard positions={HISTORY} />);
    const card = screen.getByTestId("scorecard");
    expect(card).toHaveTextContent("8 positions closed in full");
    expect(screen.getByTestId("scorecard-edge")).toHaveTextContent(
      "Your winning positions made $300 on average and your losing ones lost $116, so those sizes break even winning 28% of the time. You won 38%, 10 points above it.",
    );
  });

  it("draws the average win and loss to one scale, and the win rate against the break-even mark", () => {
    render(<Scorecard positions={HISTORY} />);
    const [win, loss] = screen.getAllByTestId("scorecard-bar");
    expect([win.getAttribute("data-part"), loss.getAttribute("data-part")]).toEqual(["win", "loss"]);
    expect(width(win)).toBeCloseTo(100, 6);
    expect(width(loss)).toBeCloseTo((116 / 300) * 100, 6);
    const fill = screen.getByTestId("scorecard-meter-fill");
    expect(width(fill)).toBeCloseTo(37.5, 6);
    expect(fill.getAttribute("data-against")).toBe("above");
    expect(parseFloat(screen.getByTestId("scorecard-breakeven").style.left)).toBeCloseTo((116 / 416) * 100, 6);
  });

  it("gives the figures behind it", () => {
    render(<Scorecard positions={HISTORY} />);
    const stat = (id: string) => screen.getByTestId(id);
    expect(stat("stat-per-trade")).toHaveTextContent("+$40"); // (900 − 580) / 8
    expect(stat("stat-profit-factor")).toHaveTextContent("1.55");
    expect(stat("stat-largest-win")).toHaveTextContent("+$500");
    expect(stat("stat-largest-win")).toHaveTextContent("AAPL call vertical, debit, closed Mar 9");
    expect(stat("stat-largest-loss")).toHaveTextContent("−$200");
    expect(stat("stat-largest-loss")).toHaveTextContent("SPY long put, closed Mar 11");
    expect(stat("stat-streak")).toHaveTextContent("3 in a row");
    expect(stat("stat-drawdown")).toHaveTextContent("$330");
    expect(stat("stat-drawdown")).toHaveTextContent("from a high on Mar 9 to Mar 12");
  });

  it("keeps the break-even label beside its mark, even near an end (#156's review)", () => {
    // Wins average $10 and losses $190: these sizes break even winning 95% of the time.
    render(<Scorecard positions={[position("a", 10, "2026-03-02"), position("b", -190, "2026-03-03")]} />);
    const label = screen.getByTestId("scorecard-breakeven-label");
    expect(parseFloat(label.style.right)).toBeCloseTo(5, 6); // its right edge on the mark
    expect(label.style.left).toBe("");
  });

  it("starts the label at its mark when the mark is in the left half", () => {
    render(<Scorecard positions={HISTORY} />);
    expect(parseFloat(screen.getByTestId("scorecard-breakeven-label").style.left)).toBeCloseTo((116 / 416) * 100, 6);
  });

  it("says so when the sample is small", () => {
    render(<Scorecard positions={HISTORY.slice(0, 4)} />);
    expect(screen.getByTestId("scorecard")).toHaveTextContent("4 positions closed in full: few enough that one position moves these figures");
  });

  it("draws no comparison when nothing lost, and names the empty figures", () => {
    render(<Scorecard positions={[position("a", 100, "2026-03-02"), position("b", 50, "2026-03-03")]} />);
    expect(screen.getByTestId("scorecard-edge")).toHaveTextContent("None of the 2 positions closed at a loss.");
    expect(screen.queryByTestId("scorecard-bar")).toBeNull();
    expect(screen.queryByTestId("scorecard-meter-fill")).toBeNull();
    expect(within(screen.getByTestId("stat-largest-loss")).getByText("none")).toBeInTheDocument();
    expect(screen.getByTestId("stat-profit-factor")).toHaveTextContent("no losses");
    expect(screen.getByTestId("stat-drawdown")).toHaveTextContent("none");
  });

  it("draws nothing before a position closes in full", () => {
    const { container } = render(<Scorecard positions={[position("open", null, null)]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
