import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type OptionsReport, OptionsReportSchema } from "../../lib/options-schemas";
import { RAW_OPTIONS_REPORT } from "./fixture";
import { KeyStats } from "./KeyStats";

const BASE = OptionsReportSchema.parse(RAW_OPTIONS_REPORT);

/** Sessions of stored whole-chain totals: 30 alike, then the last. */
function totals(last: { call: number; put: number; call_volume: number; put_volume: number }) {
  const before = Array.from({ length: 30 }, (_, i) => ({
    date: `2026-10-${String(i + 1).padStart(2, "0")}`, call: 1_000_000, put: 800_000, call_volume: 400_000, put_volume: 300_000, expiries: 24, listed: 24,
  }));
  return [...before, { date: "2026-11-13", expiries: 24, listed: 24, ...last }];
}

function report(overrides: Partial<OptionsReport> = {}): OptionsReport {
  return {
    ...BASE,
    spot: 160,
    stock: {
      open: 158.5, day_low: 156, day_high: 164, volume: 180_000_000, average_volume: 200_000_000,
      year_low: 100, year_high: 200, dividend_yield: 0.0003,
    },
    open_interest_history: totals({ call: 1_100_000, put: 760_000, call_volume: 520_000, put_volume: 270_000 }),
    ...overrides,
  };
}

const group = (name: string) => within(screen.getByRole("group", { name }));

describe("KeyStats", () => {
  it("groups the figures: IV, open interest and volume, the stock", () => {
    render(<KeyStats report={report()} />);
    expect(screen.getByTestId("options-key-stats")).toBeInTheDocument();
    for (const name of ["Implied volatility", "Open interest and volume", "The stock"]) expect(screen.getByRole("group", { name })).toBeInTheDocument();
  });

  it("puts today's IV30 on its stored range, with the dates of the low and the high", () => {
    render(<KeyStats report={report()} />);
    const iv = group("Implied volatility");
    expect(iv.getByTestId("key-iv30")).toHaveTextContent("59.5%");
    expect(iv.getByTestId("key-iv30")).toHaveTextContent("IV30, at the money"); // ours, not tastytrade's own measure
    expect(iv.getByTestId("key-hv")).toHaveTextContent("57.0% / ");
    // The fixture carries 20 sessions' IV30 (the server sends the last 252), all in the last year.
    expect(iv.getByRole("img", { name: /^IV30 over the 20 sessions stored since Sep 20: \d+\.\d% to \d+\.\d%, now 59\.5%$/ })).toBeInTheDocument();
    expect(iv.getByTestId("key-iv-range")).toHaveTextContent(/low \d+\.\d% on [A-Z][a-z]{2} \d+.*high \d+\.\d% on [A-Z][a-z]{2} \d+/);
    // Rank needs 126 stored sessions; the fixture has 70.
    expect(iv.getByTestId("key-iv-rank")).toHaveTextContent("rank from 126 sessions");
  });

  it("stretches a range to a price outside it, the stored range shaded inside, so the dot isn't read as the high", () => {
    render(<KeyStats report={report()} />); // today's IV30, 59.5%, is above every stored session
    const bar = group("Implied volatility").getByRole("img", { name: /^IV30 over/ });
    expect(bar.querySelector("[data-testid='range-dot']")).toHaveStyle({ left: "100%" });
    const shaded = bar.querySelector("[data-testid='range-span']") as HTMLElement;
    expect(parseFloat(shaded.style.left)).toBe(0);
    expect(parseFloat(shaded.style.width)).toBeLessThan(100);
    expect(bar).toHaveTextContent("59.5%"); // the stretched end is today's
  });

  it("sets the last stored session against the 30 before it", () => {
    render(<KeyStats report={report()} />);
    const oi = group("Open interest and volume");
    expect(oi.getByText(/Nov 13 session, every expiry/)).toBeInTheDocument();
    expect(oi.getByTestId("key-calls-open")).toHaveTextContent("1.10M+10% vs 30-session avg");
    expect(oi.getByTestId("key-puts-open")).toHaveTextContent("760K\u22125% vs 30-session avg");
    expect(oi.getByTestId("key-calls-traded")).toHaveTextContent("520K+30% vs 30-session avg");
    expect(oi.getByTestId("key-put-call-volume")).toHaveTextContent("0.52avg 0.75");
  });

  it("without stored totals, gives the put/call over the expiries read and says why", () => {
    render(<KeyStats report={report({ open_interest_history: [], put_call_open_interest: 0.84, put_call_volume: 1.12 })} />);
    const oi = group("Open interest and volume");
    expect(oi.getByTestId("key-put-call-oi")).toHaveTextContent("0.84");
    expect(oi.getByTestId("key-put-call-volume")).toHaveTextContent("1.12");
    expect(oi.getByTestId("key-oi-note")).toHaveTextContent(/every expiry is stored each night for a few tickers only/i);
  });

  it("draws the day and the year as ranges with the price on them", () => {
    render(<KeyStats report={report()} />);
    const stock = group("The stock");
    expect(stock.getByRole("img", { name: "Day range: $156.00 to $164.00, price $160.00" })).toBeInTheDocument();
    expect(stock.getByRole("img", { name: "52-week range: $100.00 to $200.00, price $160.00" })).toBeInTheDocument();
    expect(stock.getByTestId("key-year-gap")).toHaveTextContent("20.0% below the 52-week high");
    expect(stock.getByTestId("key-open")).toHaveTextContent("$158.50");
    expect(stock.getByTestId("key-volume")).toHaveTextContent("180.00M\u221210% vs 3-month avg");
    expect(stock.getByTestId("key-dividend")).toHaveTextContent("0.03%");
  });

  it("leaves out the stock without Yahoo's quote, and names a yield it didn't send", () => {
    const { unmount } = render(<KeyStats report={report({ stock: null })} />);
    expect(screen.queryByRole("group", { name: "The stock" })).toBeNull();
    unmount();
    render(<KeyStats report={report({ stock: { ...report().stock!, dividend_yield: null, year_low: null, year_high: null } })} />);
    const stock = group("The stock");
    expect(stock.getByTestId("key-dividend")).toHaveTextContent("—");
    expect(stock.queryByRole("img", { name: /^52-week range/ })).toBeNull();
  });

  it("leads with a sentence on where IV sits and how busy the last session was", () => {
    render(<KeyStats report={report()} />);
    expect(screen.getByTestId("options-key-stats-summary")).toHaveTextContent(
      "IV30 of 59.5% is above every one of the 20 sessions stored; on Nov 13 options traded 13% more contracts than their 30-session average.",
    );
  });
});
