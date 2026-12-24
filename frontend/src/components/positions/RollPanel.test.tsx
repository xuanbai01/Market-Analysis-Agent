import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PositionGroup, PositionLeg, RollQuotes } from "../../lib/owner-schemas";
import { RollPanelBody } from "./RollPanel";

const HELD = "2026-12-18";
const LATER = "2027-01-15";
const quote = (bid: number, ask: number) => ({ bid, ask, mark: null, iv: null, delta: null, gamma: null, theta: null, vega: null, updated_at: null });

const SHORT_PUT: PositionLeg = {
  account: 1, kind: "put", symbol: "SPY   261218P00650000", expiry: HELD, strike: 650, quantity: -1, multiplier: 100, average_open: 5,
  adjusted: false, expires_at: `${HELD}T21:00:00Z`, quote: quote(4.05, 4.15),
};
const GROUP: PositionGroup = { underlying: "SPY", symbol: "SPY", quote: null, expiries: [HELD], legs: [SHORT_PUT] };

const QUOTES: RollQuotes = {
  symbol: "SPY", expiry: LATER, quoted_at: "2026-11-16T15:00:00Z", spot: 671, expiries: ["2026-12-11", HELD, LATER],
  strikes: [645, 650, 655], quotes: [{ strike: 650, call: null, put: quote(7.9, 8.1) }], unlisted: [], source: "tastytrade",
};

const base = {
  group: GROUP, legs: [SHORT_PUT], expiries: QUOTES.expiries, target: LATER, onTarget: () => {}, strikes: QUOTES.strikes,
  chosen: [650], onStrike: () => {}, quotes: QUOTES, note: null,
};

describe("RollPanelBody", () => {
  it("shows what the roll credits or costs at mid and at the natural price, the days it adds and the breakevens after", () => {
    render(<RollPanelBody {...base} />);
    expect(screen.getByTestId("roll-net-mid")).toHaveTextContent("Credit $390");
    expect(screen.getByTestId("roll-net-natural")).toHaveTextContent("Credit $375");
    expect(screen.getByTestId("roll-days")).toHaveTextContent("+28 days");
    expect(screen.getByTestId("roll-per-day").textContent).toBe("Credit $13.93");
    expect(screen.getByTestId("roll-breakevens")).toHaveTextContent("$641.10");
    expect(screen.getByTestId("roll-breakevens-label")).toHaveTextContent("Breakevens at Jan 15 after the roll, at mid:");
    const leg = screen.getByTestId("roll-leg");
    expect(leg).toHaveTextContent("Short $650 put");
    expect(leg).toHaveTextContent("4.10"); // to close, at mid
    expect(leg).toHaveTextContent("8.00"); // to open, at mid
  });

  it("offers only the expiries after the held one, each with the days it adds", () => {
    const onTarget = vi.fn();
    render(<RollPanelBody {...base} onTarget={onTarget} />);
    const picker = screen.getByTestId("roll-expiry") as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Jan 15, 2027 · +28 days"]);
    fireEvent.change(picker, { target: { value: LATER } });
    expect(onTarget).toHaveBeenCalledWith(LATER);
  });

  it("moves a leg to another listed strike", () => {
    const onStrike = vi.fn();
    render(<RollPanelBody {...base} onStrike={onStrike} />);
    fireEvent.change(within(screen.getByTestId("roll-leg")).getByRole("combobox"), { target: { value: "645" } });
    expect(onStrike).toHaveBeenCalledWith(0, 645);
  });

  it("says when a leg has no price, and leaves the figure out", () => {
    render(<RollPanelBody {...base} quotes={{ ...QUOTES, quotes: [{ strike: 650, call: null, put: quote(0, 8.1) }] }} />);
    expect(screen.getByTestId("roll-net-natural")).toHaveTextContent("—");
    expect(screen.getByTestId("roll-unpriced")).toHaveTextContent("A leg has no price on that basis: no bid, or no offer, to trade it at.");
  });

  it("gives no breakevens, and says why, without a mid to count the roll from", () => {
    render(<RollPanelBody {...base} quotes={{ ...QUOTES, quotes: [{ strike: 650, call: null, put: quote(0, 8.1) }] }} />);
    expect(screen.getByTestId("roll-net-mid")).toHaveTextContent("—");
    expect(screen.getByTestId("roll-breakevens")).toHaveTextContent("none without a mid to count the roll from");
  });

  it("says why there are no figures yet, and offers no expiry before tastytrade's are read", () => {
    const { rerender } = render(<RollPanelBody {...base} expiries={[]} target={null} quotes={null} note="Reading tastytrade's expiries…" />);
    expect(screen.queryByTestId("roll-expiry")).toBeNull();
    rerender(<RollPanelBody {...base} quotes={null} note="Reading tastytrade's quotes…" />);
    expect(screen.queryByTestId("roll-net-mid")).toBeNull();
    expect(screen.getByTestId("roll-note")).toHaveTextContent("Reading tastytrade's quotes…");
  });
});
