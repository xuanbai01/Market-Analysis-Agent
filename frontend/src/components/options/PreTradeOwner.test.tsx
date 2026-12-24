import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Analysis } from "../../lib/options-strategy";
import { OwnerTradesSchema } from "../../lib/owner-schemas";
import { PreTradeOwnerBody } from "./PreTradeOwner";

// A call vertical bought for $2.00 on $10 wide strikes: at most $800.
const VERTICAL: Analysis = {
  cost: 2, breakevens: [167], maxProfit: 8, maxLoss: -2, pop: 0.4,
  priced: [{ kind: "call", side: 1, strike: 165, premium: 4 }, { kind: "call", side: -1, strike: 175, premium: 2 }],
};

const fill = (id: number, date: string, action: string, quantity: number, fees: number) => ({
  id, account: 1, executed_at: `${date}T15:00:00+00:00`, date, type: "Trade", sub_type: action, action,
  symbol: "NVDA  261218C00175000", underlying: "NVDA", instrument_type: "Equity Option", quantity, fees,
});

const closed = (id: string, underlying: string, structure: string, realized: number) => ({
  id, account: 1, underlying, structure, legs: [], status: "closed", realized,
  opened_at: "2026-10-01T15:00:00+00:00", closed_at: `2026-10-${id.padStart(2, "0")}T15:00:00+00:00`,
});

const TRADES = OwnerTradesSchema.parse({
  synced: true,
  trades: [fill(1, "2026-11-02", "Buy to Open", 2, 2.28), fill(2, "2026-11-02", "Sell to Open", 2, 2.28), fill(3, "2026-12-01", "Sell to Close", 2, 0.28)],
  journal: {
    positions: [
      closed("1", "NVDA", "call vertical, debit", 100),
      closed("2", "NVDA", "call vertical, debit", -50),
      closed("3", "AMD", "call vertical, debit", 30),
      closed("4", "NVDA", "short put", 20),
    ],
  },
});

describe("PreTradeOwnerBody", () => {
  it("sets the fees against the most the strategy can make", () => {
    render(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={TRADES} error={null} />);
    const fees = screen.getByTestId("pretrade-fees");
    expect(fees).toHaveTextContent("0.3%"); // $2.56 of $800
    expect(fees).toHaveTextContent("About $2.56 to open and close these 2 legs at your average per contract: 0.3% of the most it can make.");
    expect(fees).toHaveTextContent("From 4 contracts opened and 2 closed in the year to Dec 1, 2026.");
  });

  it("names the side the figure covers when only one has fills, and shows no figure with none", () => {
    const opensOnly = { ...TRADES, trades: TRADES.trades.filter((t) => t.action !== "Sell to Close") };
    const { rerender } = render(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={opensOnly} error={null} />);
    expect(screen.getByTestId("pretrade-fees-label")).toHaveTextContent("Fees to open, at your average · of the most it can make");
    expect(screen.getByTestId("pretrade-fees-figure")).toHaveTextContent("0.3%"); // $2.28 of $800
    expect(screen.getByTestId("pretrade-fees")).toHaveTextContent("(no closing fills to go by)");
    rerender(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={{ ...TRADES, trades: [] }} error={null} />);
    expect(screen.getByTestId("pretrade-fees-label")).toHaveTextContent(/^Fees$/);
    expect(screen.queryByTestId("pretrade-fees-figure")).toBeNull();
    expect(screen.getByTestId("pretrade-fees")).toHaveTextContent("No option fills in your trades to estimate the fees from.");
  });

  it("gives the owner's record on the structure, the ticker and both", () => {
    render(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={TRADES} error={null} />);
    const rows = screen.getAllByTestId("pretrade-record-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Call vertical, debit3 closed, 67% won, +$80 (few to go by)",
      "NVDA3 closed, 67% won, +$70 (few to go by)",
      "Both2 closed, 50% won, +$50 (few to go by)",
    ]);
  });

  it("says what the record is of when nothing has closed", () => {
    render(<PreTradeOwnerBody symbol="TSLA" analysis={{ ...VERTICAL, cost: -2 }} trades={TRADES} error={null} />);
    expect(screen.getAllByTestId("pretrade-record-row").map((r) => r.textContent)).toEqual([
      "Call vertical, creditnone closed",
      "TSLAnone closed",
      "Bothnone closed",
    ]);
  });

  it("says while the trades are read, and why they couldn't be", () => {
    const { rerender } = render(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={null} error={null} />);
    expect(screen.getByTestId("pretrade-owner-note")).toHaveTextContent("Reading your trades…");
    rerender(<PreTradeOwnerBody symbol="NVDA" analysis={VERTICAL} trades={null} error="The trade copy isn't set up: OWNER_VAULT_KEY isn't set." />);
    expect(screen.getByTestId("pretrade-owner-note")).toHaveTextContent("Your trades couldn't be read: The trade copy isn't set up: OWNER_VAULT_KEY isn't set.");
    expect(screen.queryByTestId("pretrade-fees")).toBeNull();
  });
});
