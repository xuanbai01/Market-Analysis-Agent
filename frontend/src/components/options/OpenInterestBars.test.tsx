import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OpenInterestBars } from "./OpenInterestBars";

// The test DOM has no layout: the chart's width is whatever this says.
const measured = vi.hoisted(() => ({ width: null as number | null }));
vi.mock("../../lib/use-measured-width", () => ({ useMeasuredWidth: () => [() => {}, measured.width] }));

const POINTS = [
  { strike: 95, call: 10, put: 400 },
  { strike: 100, call: 50, put: 50 },
  { strike: 105, call: 600, put: 5 },
];
const MARKERS = [
  ["t-max-pain", "max pain $100.00"],
  ["t-call-wall", "call wall $105.00"],
  ["t-put-wall", "put wall $95.00"],
] as const;

function draw() {
  return render(
    <OpenInterestBars points={POINTS} spot={100.5} maxPain={100} walls={{ call: 105, put: 95 }} domain={[90, 110]} label="test chart" testId="t" />,
  );
}

afterEach(() => {
  measured.width = null;
});

describe("OpenInterestBars", () => {
  it("labels every line on a wide chart, after the bars so no bar covers a label", () => {
    measured.width = 900;
    draw();
    const svg = screen.getByRole("img", { name: "test chart" });
    for (const [id, text] of [["t-price", "price $100.50"], ...MARKERS]) {
      const marker = screen.getByTestId(id);
      expect(marker.querySelector("text")).toHaveTextContent(text);
      // On a box of the background, at least as wide as its characters, so nothing shows between the letters.
      const box = marker.querySelector("rect");
      expect(box?.compareDocumentPosition(marker.querySelector("text")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(Number(box?.getAttribute("width"))).toBeGreaterThanOrEqual(text.length * 7.2);
      // Painted last: nothing drawn after a marker but other markers.
      expect([...svg.children].slice([...svg.children].indexOf(marker)).every((el) => el.getAttribute("data-testid")?.startsWith("t-"))).toBe(true);
    }
  });

  it("draws every line before any label, so no line crosses a label", () => {
    // On a phone the price's label spans the lines beside it (max pain, a wall).
    for (const width of [900, 360]) {
      measured.width = width;
      const { unmount } = draw();
      const svg = screen.getByRole("img", { name: "test chart" });
      const order = [...svg.children].map((el) => el.getAttribute("data-testid") ?? "");
      const lines = order.flatMap((id, i) => (id.endsWith("-line") ? [i] : []));
      const labels = order.flatMap((id, i) => (/^t-(price|max-pain|call-wall|put-wall)$/.test(id) ? [i] : []));
      expect(lines).toHaveLength(4);
      expect(labels).toHaveLength(4);
      expect(Math.max(...lines)).toBeLessThan(Math.min(...labels));
      unmount();
    }
  });

  it("on a phone labels only the price, naming the other lines in the legend", () => {
    measured.width = 360;
    draw();
    expect(screen.getByTestId("t-price").querySelector("text")).toHaveTextContent("price $100.50");
    for (const [id, text] of MARKERS) {
      const marker = screen.getByTestId(id);
      // No label over the bars, but the line still says what it is.
      expect(marker.querySelector("text")).toBeNull();
      expect(marker.querySelector("title")).toHaveTextContent(text);
      const legend = screen.getByTestId("t").firstElementChild as HTMLElement;
      expect(within(legend).getByText(text)).toBeInTheDocument();
    }
  });

  it("names a line beyond the strikes drawn in the legend, at any width", () => {
    measured.width = 900;
    render(<OpenInterestBars points={POINTS} spot={100.5} maxPain={155} domain={[90, 110]} label="far" testId="f" />);
    expect(screen.queryByTestId("f-max-pain")).toBeNull();
    const legend = screen.getByTestId("f").firstElementChild as HTMLElement;
    expect(within(legend).getByText("max pain $155.00 (off the chart)")).toBeInTheDocument();
  });

  it("draws one side only when asked, with its wall", () => {
    render(<OpenInterestBars points={POINTS} spot={100.5} walls={{ call: 105, put: 95 }} side="puts" label="puts" testId="p" />);
    expect(screen.queryAllByTestId("p-call")).toHaveLength(0);
    expect(screen.getAllByTestId("p-put")).toHaveLength(3);
    expect(screen.queryByTestId("p-call-wall")).toBeNull();
    expect(screen.getByTestId("p-put-wall")).toBeInTheDocument();
  });
});
