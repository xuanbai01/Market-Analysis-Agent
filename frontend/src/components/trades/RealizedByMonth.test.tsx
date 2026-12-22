import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CHAR_W } from "./chart-kit";
import { RealizedByMonth } from "./RealizedByMonth";

const MONTHS = [
  { month: "2026-09", realized: 420.5 },
  { month: "2026-10", realized: -180.25 },
  { month: "2026-11", realized: 95 },
];

describe("RealizedByMonth", () => {
  it("draws a bar a month, gains up and losses down from one zero line", () => {
    render(<RealizedByMonth months={MONTHS} width={480} />);
    const bars = screen.getAllByTestId("realized-bar");
    expect(bars.map((b) => b.getAttribute("data-sign"))).toEqual(["gain", "loss", "gain"]);
    expect(screen.getByTestId("realized-zero-line")).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAccessibleName(/Realized P&L by month, Sep 2026 to Nov 2026/);
  });

  it("gives the month and its figure on hover", () => {
    render(<RealizedByMonth months={MONTHS} width={480} />);
    fireEvent.mouseEnter(screen.getAllByTestId("realized-hit")[1]);
    expect(screen.getByTestId("realized-tooltip")).toHaveTextContent("Oct 2026");
    expect(screen.getByTestId("realized-tooltip")).toHaveTextContent("−$180.25");
  });

  it("keeps the end months' names inside a narrow chart", () => {
    render(<RealizedByMonth months={MONTHS} width={200} />);
    const labels = screen.getAllByTestId("realized-month");
    expect(labels.map((t) => t.textContent)).toEqual(["Sep 2026", "Nov 2026"]);
    for (const t of labels) {
      const half = ((t.textContent ?? "").length * CHAR_W) / 2;
      const x = Number(t.getAttribute("x"));
      expect(x - half).toBeGreaterThanOrEqual(0);
      expect(x + half).toBeLessThanOrEqual(200);
    }
  });

  it("never prints the last month's name over the one before it", () => {
    const four = [...MONTHS, { month: "2026-12", realized: 40 }];
    render(<RealizedByMonth months={four} width={250} />);
    const xs = screen.getAllByTestId("realized-month").map((t) => Number(t.getAttribute("x")));
    expect(screen.getAllByTestId("realized-month").at(-1)?.textContent).toBe("Dec 2026"); // the last month keeps its name
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(8 * 6.7 + 8);
  });

  it("draws nothing with no closed month", () => {
    const { container } = render(<RealizedByMonth months={[]} width={480} />);
    expect(container).toBeEmptyDOMElement();
  });
});
