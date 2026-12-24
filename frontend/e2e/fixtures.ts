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

const quote = (mark: number, greeks: object = {}) => ({
  bid: mark - 0.05, ask: mark + 0.05, mark, iv: null, delta: null, gamma: null, theta: null, vega: null,
  updated_at: "2026-11-16T15:00:00Z", ...greeks,
});

/** Made-up holdings: 100 NVDA shares with a short call against them, and a
 *  long SPY put. The tests pin the clock to 2026-11-16, before the expiries. */
export const OPEN_POSITIONS = {
  as_of: "2026-11-16T15:00:05Z",
  priced_at: "2026-11-16T15:00:05Z",
  accounts: 1,
  source: "tastytrade",
  groups: [
    {
      underlying: "NVDA", symbol: "NVDA", quote: quote(163.2), expiries: ["2026-12-11"],
      legs: [
        { account: 1, kind: "stock", symbol: "NVDA", quantity: 100, multiplier: 1, average_open: 150, quote: quote(163.2) },
        {
          account: 1, kind: "call", symbol: "NVDA  261211C00175000", expiry: "2026-12-11", strike: 175, quantity: -1, multiplier: 100,
          average_open: 4, expires_at: "2026-12-11T21:00:00Z", quote: quote(3.2, { iv: 0.58, delta: 0.3, gamma: 0.02, theta: -0.12, vega: 0.18 }),
        },
      ],
    },
    {
      underlying: "SPY", symbol: "SPY", quote: quote(671), expiries: ["2026-12-18"],
      legs: [
        {
          account: 1, kind: "put", symbol: "SPY   261218P00650000", expiry: "2026-12-18", strike: 650, quantity: 1, multiplier: 100,
          average_open: 5, expires_at: "2026-12-18T21:00:00Z", quote: quote(4.1, { iv: 0.16, delta: -0.25, gamma: 0.01, theta: -0.15, vega: 0.6 }),
        },
      ],
    },
  ],
  unanalysed: [],
};

/** The roll route's answer for a held position (made up): tastytrade's
 *  expiries, the asked expiry's strikes and a quote for each strike asked. */
export function rollQuotes(url: URL) {
  const expiry = url.pathname.split("/").pop() as string;
  const asked = (url.searchParams.get("strikes") ?? "").split(",").filter(Boolean).map(Number);
  const strikes = [630, 640, 650, 660, 670];
  return {
    symbol: url.pathname.split("/")[4], expiry, quoted_at: "2026-11-16T15:00:05Z", spot: 671,
    expiries: ["2026-12-18", "2027-01-15", "2027-02-19"], strikes,
    quotes: asked.filter((k) => strikes.includes(k)).map((k) => ({ strike: k, call: quote(4 + (671 - k) / 10), put: quote(4 + (k - 630) / 10) })),
    unlisted: asked.filter((k) => !strikes.includes(k)), source: "tastytrade",
  };
}

/** The options page fixture's chain, with positioning, so max pain and the walls draw. */
export const POSITIONS_CHAIN = {
  ...RAW_OPTIONS_REPORT.chain,
  positioning: {
    call_open_interest: 1000, put_open_interest: 800, put_call: 0.8, max_pain: 160, call_gex: 1, put_gex: -1, net_gex: 0,
    call_dex: 1, put_dex: -1, net_dex: 0, call_wall: 175, put_wall: 150, gamma_flip: null,
    assumption: "Gamma exposure assumes dealers are long the calls and short the puts.",
  },
};

/** The options page's report with everything its key stats draw: the
 *  stock's day and year, and 31 sessions of stored whole-chain totals. */
export const OPTIONS_WITH_KEY_STATS = {
  ...RAW_OPTIONS_REPORT,
  chain: POSITIONS_CHAIN,
  previous_close: 161.2,
  stock: {
    open: 161.5, day_low: 159.8, day_high: 164.1, volume: 182_000_000, average_volume: 205_000_000,
    year_low: 86.6, year_high: 212.2, dividend_yield: 0.0002,
  },
  open_interest_history: Array.from({ length: 31 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
    call: 9_000_000 + i * 20_000, put: 8_500_000 + i * 10_000, call_volume: 3_000_000 + (i % 5) * 100_000, put_volume: 2_600_000,
    expiries: 24, listed: 24,
  })),
};

/** The watchlist screener's answer for NVDA, KO and a ticker tastytrade has nothing for. Made up. */
export const SCREENER = {
  as_of: "2026-12-23T15:00:00Z",
  rows: [
    {
      symbol: "NVDA",
      metrics: { iv_index: 0.5, iv30: 0.5, iv_rank: 0.62, iv_percentile: 0.7, hv30: 0.4, hv60: 0.42, hv90: 0.45, updated_at: null },
      expected_move_30d: 0.143, next_report: "2027-01-28", report_time: "AMC", report_estimated: true, days_to_report: 36,
    },
    {
      symbol: "KO",
      metrics: { iv_index: 0.18, iv30: 0.18, iv_rank: 0.15, iv_percentile: 0.2, hv30: 0.2, hv60: 0.19, hv90: 0.18, updated_at: null },
      expected_move_30d: 0.052, next_report: "2027-02-10", report_time: "BMO", report_estimated: null, days_to_report: 49,
    },
  ],
  missing: ["ZZZZ"],
  source: "tastytrade",
};

/** A fund's options page: no earnings report, so its macro events instead, and
 *  Cboe's VIX family beside its term structure. Made up. */
export const FUND_REPORT = { ...RAW_OPTIONS_REPORT, symbol: "SPY", name: "SPDR S&P 500 ETF Trust", earnings: null };
export const FUND_OVERVIEW = {
  ...OVERVIEW,
  vol_curve: [
    { symbol: "^VIX9D", label: "VIX9D", tracks: "S&P 500", days: 9, value: 51.0, as_of: "2026-11-13" },
    { symbol: "^VIX", label: "VIX", tracks: "S&P 500", days: 30, value: 56.0, as_of: "2026-11-13" },
    { symbol: "^VIX3M", label: "VIX3M", tracks: "S&P 500", days: 93, value: 54.0, as_of: "2026-11-13" },
    { symbol: "^VIX6M", label: "VIX6M", tracks: "S&P 500", days: 183, value: 52.5, as_of: "2026-11-13" },
  ],
};
export const MACRO = {
  symbol: "SPY",
  quoted_at: "2026-11-13T16:00:00-05:00",
  spot: 162.85,
  calendar_through: "2027-12-31",
  unavailable: null,
  events: [
    { day: "2026-12-04", kinds: ["jobs"], label: "Jobs report", implied_move: 0.0072, event_sigma: 0.009, base_vol: 0.112, method: "before_and_after", refused: null, expiries: ["2026-12-03", "2026-12-04"] },
    { day: "2026-12-09", kinds: ["fomc"], label: "FOMC decision", implied_move: 0.011, event_sigma: 0.0138, base_vol: 0.118, method: "before_and_after", refused: null, expiries: ["2026-12-08", "2026-12-09"] },
    { day: "2026-12-10", kinds: ["cpi"], label: "CPI", implied_move: null, event_sigma: null, base_vol: null, method: null, refused: "the listed expiries don't separate it from the FOMC decision on Dec 9", expiries: [] },
  ],
};

/** The home page's past reports: made-up tickers, newest first. */
export const PAST_REPORTS = [
  { symbol: "ACME", focus: "full", report_date: "2026-12-18", generated_at: "2026-12-18T21:00:00Z", overall_confidence: "high" },
  { symbol: "BOLT", focus: "earnings", report_date: "2026-12-17", generated_at: "2026-12-17T15:30:00Z", overall_confidence: "medium" },
  { symbol: "CRUX", focus: "full", report_date: "2026-12-10", generated_at: "2026-12-10T14:05:00Z", overall_confidence: "low" },
];

const LENS_METRIC = { key: "capex", label: "Capex", short: "capex", definition: "Capex is purchases of property and equipment." };

/** Five made-up companies over ten years: revenue, its yearly growth, and
 *  capex as a share of revenue in the first and last year. */
const LENS_COMPANIES: [string, string, number, number, number, number][] = [
  ["ALFA", "Alfa Holdings", 90e9, 1.12, 0.06, 0.22],
  ["BRIO", "Brio Networks", 160e9, 1.06, 0.04, 0.07],
  ["CADE", "Cadence Retail", 240e9, 1.09, 0.05, 0.11],
  ["DUNE", "Dune Software", 40e9, 1.15, 0.03, 0.05],
  ["EMBR", "Ember Devices", 120e9, 1.03, 0.08, 0.14],
];

const LENS_YEARS = Array.from({ length: 10 }, (_, i) => 2016 + i);

const LENS_POINTS = LENS_COMPANIES.map(([ticker, name, revenue0, growth, first, last]) => ({
  ticker,
  name,
  points: LENS_YEARS.map((year, i) => {
    const revenue = Math.round(revenue0 * growth ** i);
    const intensity = first + ((last - first) * i) / (LENS_YEARS.length - 1);
    const value = Math.round(revenue * intensity);
    const ocf = Math.round(revenue * 0.3);
    return { year, value, revenue, ocf, intensity: value / revenue, to_ocf: value / ocf };
  }),
}));

/** The share at `q` of sorted values, interpolated as numpy does by default. */
function quantile(sorted: number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
}

const LENS_STATS = LENS_YEARS.map((year, i) => {
  const rows = LENS_POINTS.map((c) => ({ ticker: c.ticker, ...c.points[i] })).sort((a, b) => a.intensity - b.intensity);
  const shares = rows.map((r) => r.intensity);
  return {
    year,
    companies: rows.length,
    median: quantile(shares, 0.5),
    p25: quantile(shares, 0.25),
    p75: quantile(shares, 0.75),
    low: shares[0],
    low_ticker: rows[0].ticker,
    high: shares[shares.length - 1],
    high_ticker: rows[rows.length - 1].ticker,
    total: rows.reduce((sum, r) => sum + r.value, 0),
  };
});

const LENS_SOURCE = { tool: "computed.analytics", fetched_at: "2026-12-18T21:00:00Z" };

export const LENSES = [
  { id: "megacap-capex", title: "Made-up capex", description: "How much of their revenue five companies reinvest.", tickers: LENS_COMPANIES.map((c) => c[0]), metric: LENS_METRIC },
  { id: "megacap-sbc", title: "Made-up stock pay", description: "Stock-based compensation as a share of revenue.", tickers: ["ALFA", "BRIO", "CADE"], metric: { ...LENS_METRIC, key: "sbc", label: "SBC", short: "SBC" } },
];

/** A lens with one company left out, so the page names it. */
export const LENS = {
  ...LENSES[0],
  method: "SEC XBRL annual filings, made up for the browser test.",
  years: LENS_YEARS,
  companies: LENS_POINTS,
  stats: LENS_STATS,
  facts: [
    { description: "Highest capex intensity, CY2025: ALFA", value: LENS_STATS[9].high, unit: "fraction", source: LENS_SOURCE, history: [] },
    { description: "Median capex intensity, CY2025", value: LENS_STATS[9].median, unit: "fraction", source: LENS_SOURCE, history: [] },
  ],
  narrative: {
    headline: "One company's spending pulled away from the group.",
    points: [
      { title: "A widening gap", text: "ALFA's capex is the largest share of revenue in the group.", claim_refs: [{ section: "Lens", index: 0 }] },
      { title: "The middle", text: "The median company spends about a tenth of its revenue.", claim_refs: [{ section: "Lens", index: 1 }] },
    ],
  },
  generated_at: "2026-12-18T21:00:00Z",
  excluded: ["FOXR"],
};

/**
 * A made-up stored session of open interest by strike (the walls page):
 * three expiries, strikes 1% apart within 10% of the price, calls piling
 * up above it and puts below, with a wall each side.
 */
export function openInterest(symbol: string, spot: number) {
  const expiry = (iso: string, days: number, scale: number) => {
    const strikes = Array.from({ length: 21 }, (_, i) => Math.round(spot * (0.9 + i * 0.01)));
    const calls = strikes.map((k) => (k > spot ? Math.round(scale * (k === strikes[14] ? 9 : 1 + (k - spot) / spot * 20)) : Math.round(scale * 0.3)));
    const puts = strikes.map((k) => (k < spot ? Math.round(scale * (k === strikes[6] ? 8 : 1 + (spot - k) / spot * 15)) : Math.round(scale * 0.2)));
    return {
      expiry: iso, days, max_pain: strikes[10],
      call_open_interest: calls.reduce((a, b) => a + b, 0), put_open_interest: puts.reduce((a, b) => a + b, 0),
      strikes, calls, puts,
    };
  };
  return {
    symbol, trade_date: "2026-12-18", as_of: "2026-12-18T21:00:00Z", spot, band: 0.3,
    sessions: ["2026-12-18", "2026-12-17"],
    expiries: [expiry("2026-12-21", 1, 400), expiry("2026-12-24", 6, 900), expiry("2027-01-15", 28, 6000)],
  };
}
