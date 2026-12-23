import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AmountBars } from "./AmountBars";
import { DistributionChart } from "./DistributionChart";
import type { LensReport } from "../../lib/schemas";
import { LENS, SBC_METRIC } from "./fixture";

/** LENS with every amount, intensity and stat multiplied by `f`. */
function scaled(f: number): LensReport {
  return {
    ...LENS,
    companies: LENS.companies.map((c) => ({
      ...c,
      points: c.points.map((p) => ({
        ...p,
        value: p.value === null ? null : p.value * f,
        intensity: p.intensity === null ? null : p.intensity * f,
      })),
    })),
    stats: LENS.stats.map((s) => ({
      ...s,
      median: s.median * f,
      p25: s.p25 * f,
      p75: s.p75 * f,
      low: s.low * f,
      high: s.high * f,
      total: s.total * f,
    })),
  };
}

function svgTexts(container: HTMLElement, pattern: RegExp): string[] {
  return Array.from(container.querySelectorAll("text"))
    .filter((t) => t.getAttribute("data-testid") === null)
    .map((t) => t.textContent ?? "")
    .filter((t) => pattern.test(t));
}

describe("DistributionChart", () => {
  it("draws a dot per reported company-year, the median and the middle-50% band", () => {
    render(<DistributionChart report={LENS} />);
    expect(screen.getAllByTestId("lens-dot")).toHaveLength(8); // CCC missed 2023
    expect(screen.getByTestId("lens-median")).toBeInTheDocument();
    expect(screen.getByTestId("lens-iqr")).toBeInTheDocument();
  });

  it("labels each company directly at the latest year", () => {
    render(<DistributionChart report={LENS} />);
    expect(screen.getAllByTestId("lens-end-label").map((l) => l.textContent)).toEqual(["AAA", "CCC", "BBB"]);
  });

  it("starts the axis at 0%", () => {
    const { container } = render(<DistributionChart report={LENS} />);
    const labels = Array.from(container.querySelectorAll("text")).map((t) => t.textContent);
    expect(labels).toContain("0%");
  });

  it("labels a 2.5% step exactly instead of rounding it", () => {
    // Highest intensity 12%: niceTicks steps by 2.5%, and the SBC lens read
    // "0%, 3%, 5%, 8%, 10%, 13%".
    const { container } = render(<DistributionChart report={scaled(0.48)} />);
    expect(svgTexts(container, /%$/)).toEqual(["0%", "2.5%", "5%", "7.5%", "10%", "12.5%"]);
  });

  it("ranks every company on hover, with the median and band", () => {
    render(<DistributionChart report={LENS} />);
    fireEvent.mouseEnter(screen.getAllByTestId("lens-column")[2]);
    const tip = screen.getByTestId("lens-tooltip");
    expect(tip).toHaveTextContent("CY2025");
    expect(tip).toHaveTextContent("median 10.0% · middle 50% 6.5%–17.5%");
    expect(tip.textContent?.indexOf("AAA")).toBeLessThan(tip.textContent?.indexOf("BBB") ?? 0);
  });
});

describe("AmountBars", () => {
  it("stacks one segment per company-year with spend, totals on top", () => {
    render(<AmountBars report={LENS} />);
    expect(screen.getAllByTestId("lens-segment")).toHaveLength(8);
    expect(screen.getAllByTestId("lens-bar-total").map((t) => t.textContent)).toEqual(["$22B", "$37B", "$53B"]);
  });

  it("labels a $2.5B step exactly instead of rounding it", () => {
    const { container } = render(<AmountBars report={scaled(0.18)} />); // largest year $9.5B
    expect(svgTexts(container, /^\$/)).toEqual(["$0", "$2.5B", "$5B", "$7.5B", "$10B"]);
  });

  it("lists each company's spend on hover, largest first", () => {
    render(<AmountBars report={LENS} />);
    fireEvent.mouseEnter(screen.getAllByTestId("lens-bar-column")[2]);
    const tip = screen.getByTestId("lens-bars-tooltip");
    expect(tip).toHaveTextContent("CY2025");
    expect(tip).toHaveTextContent("$53.0B");
    expect(tip.textContent?.indexOf("AAA")).toBeLessThan(tip.textContent?.indexOf("CCC") ?? 0);
  });
});

describe("charts name the lens's metric", () => {
  it("describes the bars and the distribution in the metric's words", () => {
    const sbc = { ...LENS, metric: SBC_METRIC };
    render(
      <>
        <DistributionChart report={sbc} />
        <AmountBars report={sbc} />
      </>,
    );
    const labels = screen.getAllByRole("img").map((svg) => svg.getAttribute("aria-label") ?? "");
    expect(labels[0]).toMatch(/^SBC intensity by company/);
    expect(labels[1]).toMatch(/^Total SBC by year/);
  });
});

describe("keyboard", () => {
  it("names each chart's box and lets a keyboard reach it when it scrolls", () => {
    // The browser tests' phone and desktop both fit the charts now, so axe
    // would no longer notice a box that lost its stop.
    render(
      <>
        <DistributionChart report={LENS} />
        <AmountBars report={LENS} />
      </>,
    );
    for (const id of ["lens-distribution", "lens-bars"]) {
      const box = screen.getByTestId(id);
      expect(box).toHaveAttribute("data-scroll-region");
      expect(box).toHaveAttribute("role", "group");
      expect(box.getAttribute("aria-label")).toMatch(/capex/i);
    }
  });
});

describe("narrow containers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never draws a negative width when the container measures tiny", () => {
    // A container caught mid-resize reported ~100 px; the inner width went
    // negative and the browser rejected the rects.
    class TinyObserver {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width: 100 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", TinyObserver);
    const { container } = render(
      <>
        <DistributionChart report={LENS} />
        <AmountBars report={LENS} />
      </>,
    );
    const widths = Array.from(container.querySelectorAll("rect")).map((r) => Number(r.getAttribute("width")));
    expect(widths.length).toBeGreaterThan(0);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(0);
  });

  it("on a phone, skips every other year back from the latest, so the last two aren't side by side", () => {
    class PhoneObserver {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width: 300 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", PhoneObserver);
    const years = Array.from({ length: 10 }, (_, i) => 2016 + i);
    const stat = (year: number) => ({ year, companies: 1, median: 0.1, p25: 0.1, p75: 0.1, low: 0.1, low_ticker: "AAA", high: 0.1, high_ticker: "AAA", total: 1e9 });
    const decade: LensReport = {
      ...LENS,
      years,
      companies: [{ ticker: "AAA", name: "Alpha", points: years.map((year) => ({ year, value: 1e9, revenue: 1e10, ocf: 3e9, intensity: 0.1, to_ocf: 0.33 })) }],
      stats: years.map(stat),
    };
    const { container } = render(<DistributionChart report={decade} />);
    const shown = svgTexts(container, /^'\d\d$/);
    expect(shown).toEqual(["'17", "'19", "'21", "'23", "'25"]);
  });
});
