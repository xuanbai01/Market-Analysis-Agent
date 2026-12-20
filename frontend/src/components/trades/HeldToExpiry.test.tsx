import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ApiError } from "../../lib/api";
import { type HeldToExpiry, HeldToExpirySchema, type JournalPosition, JournalPositionSchema } from "../../lib/owner-schemas";
import { HeldToExpiryView } from "./HeldToExpiry";

function position(id: string, underlying: string, structure: string, opened: string): JournalPosition {
  return JournalPositionSchema.parse({
    id, account: 1, underlying, structure, status: "closed", ended_by: "closed", opened_on: opened,
    legs: [{ symbol: `${underlying.padEnd(6)}261218C00175000`, kind: "call", expiry: "2026-12-18", strike: 175, quantity: -1, closed: 1 }],
    realized: 1,
  });
}

const POSITIONS = [
  position("order-1", "NVDA", "call vertical, credit", "2026-10-01"),
  position("order-2", "AMD", "short call", "2026-10-15"),
  position("order-3", "NVDA", "long put", "2026-09-20"),
  position("order-4", "NVDA", "short put", "2026-11-01"),
  position("order-5", "SPX", "iron condor", "2026-11-03"),
];

const DATA: HeldToExpiry = HeldToExpirySchema.parse({
  positions: [
    { id: "order-1", underlying: "NVDA", expiry: "2026-12-18", closed_on: "2026-10-21", settle: 178, realized: 80, held: -120 },
    { id: "order-2", underlying: "AMD", expiry: "2026-11-20", closed_on: "2026-11-02", settle: 150, realized: 120, held: 300 },
    { id: "order-3", underlying: "NVDA", expiry: "2026-10-16", closed_on: "2026-10-01", settle: 170, realized: -60.5, held: -60.5 },
  ],
  not_yet: [{ id: "order-4", underlying: "NVDA", expiry: "2027-01-15", reason: "its expiry hasn't closed yet" }],
  left_out: [{ id: "order-5", underlying: "SPX", expiry: "2026-12-18", reason: "an index option: it settles on an index print, not a stock's close" }],
});

function view(props: Partial<Parameters<typeof HeldToExpiryView>[0]> = {}) {
  return render(<HeldToExpiryView data={DATA} pending={false} error={null} positions={POSITIONS} underlying="" {...props} />);
}

describe("HeldToExpiryView", () => {
  it("puts what closing early made beside holding to expiry, in figures and words", () => {
    view();
    const panel = screen.getByTestId("held-to-expiry");
    expect(within(screen.getByTestId("held-made")).getByText("+$140")).toBeInTheDocument();
    expect(within(screen.getByTestId("held-held")).getByText("+$120")).toBeInTheDocument();
    expect(within(screen.getByTestId("held-edge")).getByText("+$20")).toBeInTheDocument();
    expect(panel).toHaveTextContent("Closing early made $20 more than holding to expiry would have, over 3 positions closed early.");
    expect(panel).toHaveTextContent("Holding would have done better on 1 of them and closing early on 1; on 1 they'd have come to the same.");
  });

  it("draws each position as a pair, newest close first, with its figures to the cent", () => {
    view();
    const rows = screen.getAllByTestId("held-row");
    expect(rows.map((r) => r.getAttribute("data-id"))).toEqual(["order-2", "order-1", "order-3"]);
    expect(rows[0]).toHaveTextContent("AMD short call");
    // The price is the underlying's on the expiry day, and says so.
    expect(rows[0]).toHaveTextContent("closed Nov 2 · expiry Nov 20, AMD at $150.00");
    expect(rows[0]).toHaveTextContent("+$120.00");
    expect(rows[0]).toHaveTextContent("+$300.00");
    expect(rows[0]).toHaveTextContent("−$180.00");
    expect(rows[1]).toHaveTextContent("+$200.00");
    // The sign is in the words as well as the colour.
    expect(within(rows[0]).getByTestId("held-row-edge")).toHaveClass("text-strata-neg");
    expect(within(rows[1]).getByTestId("held-row-edge")).toHaveClass("text-strata-pos");
    expect(within(rows[1]).getByTestId("held-made-dot")).toBeInTheDocument();
    expect(within(rows[1]).getByTestId("held-held-dot")).toBeInTheDocument();
    expect(screen.getByTestId("held-legend")).toHaveTextContent("made, closing early");
  });

  it("follows the underlying picked", () => {
    view({ underlying: "NVDA" });
    expect(screen.getAllByTestId("held-row").map((r) => r.getAttribute("data-id"))).toEqual(["order-1", "order-3"]);
    expect(within(screen.getByTestId("held-edge")).getByText("+$200")).toBeInTheDocument();
    expect(screen.getByTestId("held-not-compared")).toHaveTextContent("NVDA short put, expiring Jan 15, 2027: its expiry hasn't closed yet");
    expect(screen.getByTestId("held-not-compared")).not.toHaveTextContent("SPX");
  });

  it("says what wasn't compared, and why", () => {
    view();
    const list = screen.getByTestId("held-not-compared");
    expect(list).toHaveTextContent("NVDA short put, expiring Jan 15, 2027: its expiry hasn't closed yet");
    expect(list).toHaveTextContent("SPX iron condor, expiring Dec 18, 2026: an index option");
  });

  it("says which closed option positions it leaves out as held already", () => {
    const expired = JournalPositionSchema.parse({
      id: "order-8", account: 1, underlying: "NVDA", structure: "short put", status: "closed", ended_by: "expired",
      legs: [{ symbol: "NVDA  261218P00150000", kind: "put", expiry: "2026-12-18", strike: 150, quantity: -1, closed: 1 }], realized: 210,
    });
    const shares = JournalPositionSchema.parse({
      id: "order-9", account: 1, underlying: "NVDA", structure: "stock", status: "closed", ended_by: "closed",
      legs: [{ symbol: "NVDA", kind: "stock", expiry: null, strike: null, quantity: 100, closed: 100 }], realized: 50,
    });
    view({ positions: [...POSITIONS, expired, shares] });
    // Shares aren't an option position: not counted either way.
    expect(screen.getByTestId("held-others")).toHaveTextContent(
      "1 option position that expired, was assigned or exercised, or ended in parts: held already",
    );
    view({ positions: [...POSITIONS, expired, { ...expired, id: "order-10" }], underlying: "NVDA" });
    expect(screen.getAllByTestId("held-others")[1]).toHaveTextContent("2 option positions that expired, were assigned");
  });

  it("shows nothing for an underlying with no position closed early", () => {
    const open = JournalPositionSchema.parse({ id: "order-7", account: 1, underlying: "SPY", structure: "long put", status: "open", legs: [] });
    const { container } = view({ positions: [...POSITIONS, open], underlying: "SPY" });
    expect(container).toBeEmptyDOMElement();
  });

  it("says when every position closed early is still waiting on its expiry", () => {
    view({ underlying: "NVDA", data: { ...DATA, positions: [] } });
    expect(screen.getByTestId("held-to-expiry")).toHaveTextContent("Nothing to compare yet.");
    expect(screen.getByTestId("held-not-compared")).toHaveTextContent("NVDA short put");
  });

  it("says it's reading the closes, then why it couldn't", () => {
    const { rerender } = view({ data: undefined, pending: true });
    expect(screen.getByTestId("held-to-expiry")).toHaveTextContent(/Reading each expiry day[’']s close from Yahoo/);
    rerender(
      <HeldToExpiryView
        data={undefined}
        pending={false}
        error={new ApiError({ status: 503, title: "the trade copy's key isn't set on the server" })}
        positions={POSITIONS}
        underlying=""
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn[’']t be compared: the trade copy's key isn't set on the server/);
  });

  it("shows the ten newest, and the rest on asking", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `order-${100 + i}`, underlying: "NVDA", expiry: "2026-12-18", closed_on: `2026-10-${String(10 + i).padStart(2, "0")}`,
      settle: 178, realized: 10 * i, held: 5 * i,
    }));
    const positions = many.map((p) => position(p.id, "NVDA", "short call", "2026-10-01"));
    view({ data: HeldToExpirySchema.parse({ positions: many }), positions });
    expect(screen.getAllByTestId("held-row")).toHaveLength(10);
    expect(screen.getAllByTestId("held-row")[0].getAttribute("data-id")).toBe("order-111");
    fireEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    expect(screen.getAllByTestId("held-row")).toHaveLength(12);
  });
});
