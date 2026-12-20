/**
 * Made-up answers for the browser tests: nobody's account, no real trades.
 * The options report is the frontend's own fixture (public NVDA data from
 * Yahoo, the shape the backend writes).
 */
import { RAW_OPTIONS_REPORT } from "../src/components/options/fixture";

export { RAW_OPTIONS_REPORT };

export const OVERVIEW = {
  generated_at: "2026-12-18T21:00:00Z",
  quotes: [
    { symbol: "^GSPC", label: "S&P 500", kind: "index", unit: "points", price: 6012.4, change: 18.2, change_percent: 0.3, as_of: "2026-12-18T21:00:00Z" },
    { symbol: "^VIX", label: "VIX", kind: "volatility", unit: "points", price: 15.8, change: -0.6, change_percent: -3.7, as_of: "2026-12-18T21:00:00Z" },
  ],
  sentiment: null,
};

export const DEMO_INDEX = { symbols: [{ symbol: "AAPL", name: "Apple Inc.", generated_at: "2026-12-18T21:00:00Z" }] };

const occ = (root: string, expiry: string, kind: "C" | "P", strike: number) =>
  `${root.padEnd(6)}${expiry.slice(2).replace(/-/g, "")}${kind}${String(Math.round(strike * 1000)).padStart(8, "0")}`;

const leg = (root: string, expiry: string, kind: "C" | "P", strike: number, quantity: number, closed: number) => ({
  symbol: occ(root, expiry, kind, strike), kind: kind === "C" ? "call" : "put", expiry, strike, quantity, closed,
});

function position(
  id: string, underlying: string, structure: string, opened: string, closed: string | null,
  legs: ReturnType<typeof leg>[], cash: number, realized: number | null, fees: number, endedBy: string | null, transactions: number[],
) {
  const days = closed ? Math.round((Date.parse(closed) - Date.parse(opened)) / 86_400_000) : null;
  return {
    id, account: 1, underlying, structure, legs,
    opened_at: `${opened}T15:00:00+00:00`, closed_at: closed ? `${closed}T15:00:00+00:00` : null,
    opened_on: opened, closed_on: closed, days_held: days,
    status: closed ? "closed" : "open", ended_by: endedBy, open_cash: cash, close_cash: realized === null ? null : realized - cash,
    fees, realized, transactions,
  };
}

const POSITIONS = [
  position("order-1", "NVDA", "call vertical, credit", "2026-09-02", "2026-10-01",
    [leg("NVDA", "2026-10-16", "C", 190, -1, 1), leg("NVDA", "2026-10-16", "C", 195, 1, 1)], 157.8, 97.6, 2.4, "closed", [1, 2, 3, 4]),
  position("order-2", "SPY", "short put", "2026-08-04", "2026-08-21",
    [leg("SPY", "2026-08-21", "P", 600, -1, 1)], 208.9, 208.9, 1.1, "expired", [5, 6]),
  position("order-3", "AMD", "short put", "2026-10-06", "2026-10-27",
    [leg("AMD", "2026-11-20", "P", 140, -1, 1)], 250.9, 160.8, 1.2, "closed", [7, 8]),
  position("order-4", "NVDA", "short call", "2026-10-20", "2026-11-13",
    [leg("NVDA", "2026-11-20", "C", 175, -1, 1)], 478.9, 357.8, 2.2, "closed", [9, 10]),
  position("order-5", "NVDA", "call calendar", "2026-11-02", "2026-11-20",
    [leg("NVDA", "2026-12-18", "C", 200, -1, 1), leg("NVDA", "2027-01-15", "C", 200, 1, 1)], -222.2, -42.4, 2.4, "closed", [11, 12, 13, 14]),
  position("order-6", "SPY", "long put", "2026-11-03", null,
    [leg("SPY", "2026-12-18", "P", 640, 2, 0)], -1222.2, null, 2.2, null, [15]),
];

const trade = (id: number, day: string, action: string, symbol: string, underlying: string, net: number, fees: number) => ({
  id, account: 1, executed_at: `${day}T15:00:00+00:00`, date: day, type: "Trade", sub_type: action, action, symbol, underlying,
  instrument_type: "Equity Option", quantity: 1, price: Math.abs(net) / 100, value: net + fees, fees, net_value: net,
});

const TRADE_ROWS = [
  trade(1, "2026-09-02", "Sell to Open", occ("NVDA", "2026-10-16", "C", 190), "NVDA", 318.9, 1.1),
  trade(2, "2026-09-02", "Buy to Open", occ("NVDA", "2026-10-16", "C", 195), "NVDA", -161.1, 1.1),
  trade(3, "2026-10-01", "Buy to Close", occ("NVDA", "2026-10-16", "C", 190), "NVDA", -80.1, 0.1),
  trade(4, "2026-10-01", "Sell to Close", occ("NVDA", "2026-10-16", "C", 195), "NVDA", 19.9, 0.1),
  trade(5, "2026-08-04", "Sell to Open", occ("SPY", "2026-08-21", "P", 600), "SPY", 208.9, 1.1),
  trade(6, "2026-08-21", "Buy to Close", occ("SPY", "2026-08-21", "P", 600), "SPY", 0, 0),
  trade(7, "2026-10-06", "Sell to Open", occ("AMD", "2026-11-20", "P", 140), "AMD", 250.9, 1.1),
  trade(8, "2026-10-27", "Buy to Close", occ("AMD", "2026-11-20", "P", 140), "AMD", -90.1, 0.1),
  trade(9, "2026-10-20", "Sell to Open", occ("NVDA", "2026-11-20", "C", 175), "NVDA", 478.9, 1.1),
  trade(10, "2026-11-13", "Buy to Close", occ("NVDA", "2026-11-20", "C", 175), "NVDA", -121.1, 1.1),
  trade(11, "2026-11-02", "Sell to Open", occ("NVDA", "2026-12-18", "C", 200), "NVDA", 298.9, 1.1),
  trade(12, "2026-11-02", "Buy to Open", occ("NVDA", "2027-01-15", "C", 200), "NVDA", -521.1, 1.1),
  trade(13, "2026-11-20", "Buy to Close", occ("NVDA", "2026-12-18", "C", 200), "NVDA", -150.1, 0.1),
  trade(14, "2026-11-20", "Sell to Close", occ("NVDA", "2027-01-15", "C", 200), "NVDA", 329.9, 0.1),
  trade(15, "2026-11-03", "Buy to Open", occ("SPY", "2026-12-18", "P", 640), "SPY", -1222.2, 2.2),
].reverse(); // newest first, as the server lists them

const totals = (realized: number, closed: number, profitable: number, fees: number, averageDays: number) => ({
  realized, closed, profitable, partly: 0, unpriced: 0, average_days: averageDays, fees,
});

export const TRADES = {
  trades: TRADE_ROWS,
  synced: true,
  reason: null,
  journal: {
    positions: POSITIONS,
    months: [
      { month: "2026-08", realized: 208.9 },
      { month: "2026-10", realized: 258.4 },
      { month: "2026-11", realized: 315.4 },
    ],
    underlyings: [
      { underlying: "AMD", realized: 160.8, months: [{ month: "2026-10", realized: 160.8 }], totals: totals(160.8, 1, 1, 1.2, 21) },
      {
        underlying: "NVDA", realized: 413,
        months: [{ month: "2026-10", realized: 97.6 }, { month: "2026-11", realized: 315.4 }], totals: totals(413, 3, 2, 7, 23.7),
      },
      { underlying: "SPY", realized: 208.9, months: [{ month: "2026-08", realized: 208.9 }], totals: totals(208.9, 1, 1, 1.1, 17) },
    ],
    totals: totals(782.7, 5, 4, 9.3, 21.8),
    unmatched: [],
  },
};

export const HELD_TO_EXPIRY = {
  positions: [
    { id: "order-4", underlying: "NVDA", expiry: "2026-11-20", closed_on: "2026-11-13", settle: 125.53, realized: 357.8, held: 478.9 },
    { id: "order-3", underlying: "AMD", expiry: "2026-11-20", closed_on: "2026-10-27", settle: 424.39, realized: 160.8, held: 250.9 },
    { id: "order-1", underlying: "NVDA", expiry: "2026-10-16", closed_on: "2026-10-01", settle: 214.13, realized: 97.6, held: -342.2 },
  ],
  not_yet: [],
  left_out: [{ id: "order-5", underlying: "NVDA", expiry: null, reason: "its legs expire on different dates: the later legs' value would need a past IV" }],
};
