/**
 * A research report for the dashboard's browser test, made up: a company
 * that doesn't exist (ACME), peers that don't (BOLT, CRUX, DYNA), figures
 * picked to light every card. Each card finds its claims by description, so
 * the descriptions are the backend's own, word for word; the card's
 * extractor in `src/lib/*-extract.ts` is where each one is read.
 */

const AT = "2026-12-18T21:00:00+00:00";

type Unit =
  | "fraction"
  | "percent"
  | "usd"
  | "usd_per_share"
  | "ratio"
  | "count"
  | "date"
  | "string";

interface Point {
  period: string;
  value: number;
}

function claim(
  description: string,
  value: number | string | null,
  unit?: Unit,
  history: Point[] = [],
  tool = "yfinance.fundamentals",
) {
  return { description, value, unit, history, source: { tool, fetched_at: AT } };
}

/** Quarterly history, oldest first, the last value in `last`'s quarter. */
function quarters(values: number[], last: [number, number] = [2026, 3]): Point[] {
  let [year, quarter] = last;
  const out: Point[] = [];
  for (let i = values.length - 1; i >= 0; i--) {
    out.unshift({ period: `${year}-Q${quarter}`, value: values[i] });
    quarter -= 1;
    if (quarter === 0) {
      quarter = 4;
      year -= 1;
    }
  }
  return out;
}

/** Fiscal years, oldest first, ending with `last`. */
function years(values: number[], last = 2025): Point[] {
  return values.map((value, i) => ({ period: String(last - values.length + 1 + i), value }));
}

/** Months of 2026, January on. */
function months(values: number[]): Point[] {
  return values.map((value, i) => ({ period: `2026-${String(i + 1).padStart(2, "0")}`, value }));
}

const PEERS = ["BOLT", "CRUX", "DYNA"] as const;
const TRAILING_PE = "P/E ratio (trailing 12 months)";
const FORWARD_PE = "P/E ratio (forward, analyst consensus)";
const PRICE_SALES = "Price-to-sales ratio (trailing 12 months)";
const EV_EBITDA = "Enterprise value to EBITDA";
const GROSS_MARGIN = "Gross margin";
const W = "last 6 months";

/** Each peer's figure for each metric, and the median of the three. */
const PEER_FIGURES: Record<string, [number, number, number]> = {
  [TRAILING_PE]: [19.5, 24.8, 33.1],
  [FORWARD_PE]: [17.2, 22.4, 29.9],
  [PRICE_SALES]: [3.1, 5.6, 9.4],
  [EV_EBITDA]: [12.8, 16.5, 24.2],
  [GROSS_MARGIN]: [0.38, 0.44, 0.57],
};

function peerClaims() {
  return Object.entries(PEER_FIGURES).flatMap(([description, figures]) => {
    const unit: Unit = description === GROSS_MARGIN ? "fraction" : "ratio";
    return [
      ...PEERS.map((peer, i) => claim(`${peer}: ${description}`, figures[i], unit)),
      claim(`Peer median: ${description}`, figures[1], unit),
    ];
  });
}

const QUALITY = [
  claim("Return on equity", 0.42, "fraction"),
  claim(GROSS_MARGIN, 0.462, "fraction", quarters([0.441, 0.447, 0.452, 0.458, 0.462])),
  claim("Operating margin", 0.308, "fraction", quarters([0.281, 0.29, 0.297, 0.301, 0.308])),
  claim("Free cash flow margin", 0.268, "fraction", quarters([0.244, 0.25, 0.259, 0.262, 0.268])),
  claim("Return on invested capital (TTM)", 0.291, "fraction"),
  claim("Net profit margin", 0.241, "fraction"),
  claim("Revenue per share", 6.84, "usd_per_share", quarters([6.02, 6.21, 6.44, 6.61, 6.84])),
  claim("Gross profit per share", 3.16, "usd_per_share", quarters([2.65, 2.78, 2.91, 3.03, 3.16])),
  claim("Operating income per share", 2.11, "usd_per_share", quarters([1.69, 1.8, 1.91, 1.99, 2.11])),
  claim("Free cash flow per share", 1.83, "usd_per_share", quarters([1.47, 1.55, 1.67, 1.73, 1.83])),
  claim("Operating cash flow per share", 2.24, "usd_per_share", quarters([1.86, 1.95, 2.05, 2.13, 2.24])),
  claim("Revenue per share, annual (SEC filings)", 25.1, "usd_per_share", years([11.2, 12.6, 13.9, 15.4, 16.8, 18.1, 19.9, 21.4, 23.2, 25.1])),
  claim("Operating income per share, annual (SEC filings)", 7.4, "usd_per_share", years([2.6, 3.0, 3.4, 3.9, 4.3, 4.8, 5.5, 6.0, 6.7, 7.4])),
  claim("Diluted EPS, annual (SEC filings)", 5.9, "usd_per_share", years([2.0, 2.3, 2.6, 3.0, 3.4, 3.8, 4.3, 4.8, 5.3, 5.9])),
  claim("Free cash flow per share, annual (SEC filings)", 6.6, "usd_per_share", years([2.4, 2.7, 3.1, 3.5, 3.9, 4.3, 4.9, 5.4, 6.0, 6.6])),
  claim("Cash + short-term investments per share", 9.8, "usd_per_share", quarters([8.6, 8.9, 9.2, 9.5, 9.8])),
  claim("Total debt per share", 6.1, "usd_per_share", quarters([5.4, 5.6, 5.8, 5.9, 6.1])),
];

const EPS_PERIODS = [1.18, 1.22, 1.27, 1.31, 1.35, 1.41, 1.48, 1.55];

const EARNINGS = [
  claim("Reported EPS (latest quarter)", 1.62, "usd_per_share", quarters([...EPS_PERIODS, 1.62])),
  claim(
    "Consensus EPS estimate (latest quarter, going in)",
    1.57,
    "usd_per_share",
    quarters([1.15, 1.24, 1.23, 1.29, 1.36, 1.38, 1.44, 1.52, 1.57]),
  ),
  claim("Next earnings report date (expected)", "2099-05-21", "date"),
  claim("Next quarter consensus EPS estimate", 1.7, "usd_per_share"),
  claim("Number of EPS beats over the last 20 quarters (or fewer if history is shorter)", 7, "count"),
  claim("Average EPS surprise (%) over the last 20 quarters of history", 2.4, "percent"),
];

const VALUATION = [
  claim(TRAILING_PE, 28.4, "ratio"),
  claim(FORWARD_PE, 25.1, "ratio"),
  claim(PRICE_SALES, 7.2, "ratio"),
  claim(EV_EBITDA, 20.3, "ratio"),
  claim("Price-to-free-cash-flow (trailing 12 months)", 27.0, "ratio"),
  claim("Gross margin, trailing 12 months", 0.462, "fraction"),
  claim("P/E at fiscal year-end (SEC filings)", 26.0, "ratio", years([21.5, 23.0, 24.0, 25.2, 26.0])),
  claim("Price-to-sales at fiscal year-end (SEC filings)", 6.6, "ratio", years([5.2, 5.6, 6.0, 6.3, 6.6])),
  claim("Price-to-free-cash-flow at fiscal year-end (SEC filings)", 25.8, "ratio", years([22.4, 23.9, 25.0, 25.4, 25.8])),
  claim("Median P/E across 5 fiscal year-ends (2021–2025)", 24.0, "ratio"),
  claim("Trailing P/E vs its own median of 24.00 across 5 fiscal year-ends: premium (+) or discount (−)", 0.183, "fraction"),
  claim("Median price-to-sales across 5 fiscal year-ends (2021–2025)", 6.0, "ratio"),
  claim("Price-to-sales vs its own median of 6.00 across 5 fiscal year-ends: premium (+) or discount (−)", 0.2, "fraction"),
  claim("Median price-to-free-cash-flow across 5 fiscal year-ends (2021–2025)", 25.0, "ratio"),
  claim("Price-to-free-cash-flow vs its own median of 25.00 across 5 fiscal year-ends: premium (+) or discount (−)", 0.08, "fraction"),
];

const CAPITAL = [
  claim("Market capitalization", 412_000_000_000, "usd"),
  claim("52-week high", 214.3, "usd_per_share"),
  claim("52-week low", 151.7, "usd_per_share"),
  claim("Capital expenditure per share", 0.41, "usd_per_share", quarters([0.33, 0.35, 0.37, 0.39, 0.41])),
  claim("Stock-based compensation per share", 0.22, "usd_per_share", quarters([0.18, 0.19, 0.2, 0.21, 0.22])),
  claim("Forward dividend yield", 0.85, "percent"),
  claim("Buyback yield (latest fiscal year)", 0.021, "fraction"),
  claim("Shareholder yield (forward dividend + latest-year buybacks)", 0.0295, "fraction"),
  claim("Dividend payout ratio (forward dividend ÷ trailing earnings)", 0.15, "fraction"),
  claim("Free cash flow ÷ dividends paid (coverage)", 6.5, "ratio"),
  claim("Free cash flow yield (trailing 12 months)", 0.037, "fraction"),
  claim("Capex as % of revenue (trailing 12 months)", 0.05, "fraction"),
  claim("Capex as % of operating cash flow (trailing 12 months)", 0.15, "fraction"),
  claim("Stock-based compensation as % of free cash flow (trailing 12 months)", 0.12, "fraction"),
  claim("Short interest, days-to-cover", 1.4, "ratio"),
];

const RISK = [
  claim("Newly added risk paragraphs vs prior 10-K", 4, "count", [], "sec.ten_k_risks_diff"),
  claim("Risk paragraphs dropped vs prior 10-K", 2, "count", [], "sec.ten_k_risks_diff"),
  claim("Risk paragraphs kept (carryover)", 61, "count", [], "sec.ten_k_risks_diff"),
  claim("Item 1A char delta vs prior 10-K", 3120, "count", [], "sec.ten_k_risks_diff"),
  claim("Cybersecurity risk paragraph delta vs prior 10-K", 2, "count", [], "sec.ten_k_risks_diff"),
  claim("Supply concentration risk paragraph delta vs prior 10-K", 1, "count", [], "sec.ten_k_risks_diff"),
  claim("Competition risk paragraph delta vs prior 10-K", -1, "count", [], "sec.ten_k_risks_diff"),
];

const MACRO = [
  claim("10Y Treasury yield (latest observation)", 4.18, "percent", months([4.4, 4.36, 4.31, 4.29, 4.33, 4.27, 4.24, 4.2, 4.22, 4.19, 4.18]), "fred.macro"),
  claim("10Y Treasury yield observation date", "2026-11-30", undefined, [], "fred.macro"),
  claim("Unemployment rate (latest observation)", 4.3, "percent", months([4.0, 4.0, 4.1, 4.1, 4.2, 4.2, 4.2, 4.3, 4.3, 4.3, 4.3]), "fred.macro"),
  claim("Unemployment rate observation date", "2026-11-30", undefined, [], "fred.macro"),
];

const INSIDERS = [
  claim(`Form 4 filings about the company, ${W}`, 18, "count", [], "sec.form_4"),
  claim("Earliest Form 4 filing in the window", "2026-06-22", "date", [], "sec.form_4"),
  claim("Most recent Form 4 filing", "2026-12-10", "date", [], "sec.form_4"),
  claim(`Purchases by officers and directors, ${W}`, 250_000, "usd", [], "sec.form_4"),
  claim(`Officers and directors who bought, ${W}`, 1, "count", [], "sec.form_4"),
  claim(`Sales by officers and directors, ${W}`, 4_100_000, "usd", [], "sec.form_4"),
  claim(`Officers and directors who sold, ${W}`, 3, "count", [], "sec.form_4"),
  claim("Share of officer and director sales made under 10b5-1 trading plans", 0.8, "fraction", [], "sec.form_4"),
  claim(`Grants, option exercises, tax withholdings and gifts, ${W} (not buys or sales)`, 9, "count", [], "sec.form_4"),
  claim(`Purchases by 10% holders and other reporting owners, ${W}`, 0, "usd", [], "sec.form_4"),
  claim(`Sales by 10% holders and other reporting owners, ${W}`, 1_200_000, "usd", [], "sec.form_4"),
  claim(`Officer and director sales as a share of market cap, ${W}`, 0.00001, "fraction", [], "sec.form_4"),
  claim(`Officer and director purchases as a share of market cap, ${W}`, 0.0000006, "fraction", [], "sec.form_4"),
  claim(`EXAMPLE JORDAN (Chief Financial Officer): net bought (+) or sold (−), ${W}`, -2_100_000, "usd", [], "sec.form_4"),
  claim(`PLACEHOLDER SAM (Director): net bought (+) or sold (−), ${W}`, 250_000, "usd", [], "sec.form_4"),
];

const BUSINESS = [
  claim(
    "Business description (from 10-K filing)",
    "Acme Devices designs and sells sensors, controllers and the software that ties them together for factories, " +
      "warehouses and utilities. It sells through distributors and directly to large accounts, and earns a growing share " +
      "of revenue from subscriptions to its monitoring service. Manufacturing is outsourced to contract partners in three " +
      "countries, and the company holds patents on its low-power radio design.",
    "string",
    [],
    "sec.ten_k_business",
  ),
  claim("Headquarters location", "Springfield, Ohio", "string", [], "sec.ten_k_business"),
  claim("Full-time employee count", 12_400, "count", [], "sec.ten_k_business"),
];

const NEWS_ITEMS: [string, "positive" | "neutral" | "negative", string][] = [
  ["Acme beats on revenue as subscriptions grow", "positive", "earnings"],
  ["Acme opens a second contract plant", "neutral", "supply"],
  ["Regulator asks about Acme's radio licence", "negative", "regulatory"],
  ["Acme adds a utilities product line", "positive", "product"],
];

const NEWS = NEWS_ITEMS.map(([title, sentiment, category], i) => ({
  description: title,
  value: sentiment,
  history: [],
  source: {
    tool: "yahoo.news",
    fetched_at: `2026-12-${String(10 + i).padStart(2, "0")}T14:00:00+00:00`,
    url: `https://example.com/acme/${i + 1}`,
    detail: `category=${category}`,
  },
}));

function section(title: string, claims: unknown[], card_narrative: string | null = null) {
  return { title, confidence: "high", summary: `${title}: made up for the browser test.`, card_narrative, claims };
}

/** A healthy report: every card has something to draw. */
export const REPORT = {
  symbol: "ACME",
  name: "Acme Devices Inc.",
  sector: "megacap_tech",
  generated_at: AT,
  overall_confidence: "high",
  layout_signals: {
    is_unprofitable_ttm: false,
    beat_rate_below_30pct: false,
    cash_runway_quarters: 14,
    gross_margin_negative: false,
    debt_rising_cash_falling: true,
  },
  tool_calls_audit: [
    "fetch_fundamentals: ok",
    "fetch_earnings: ok",
    "fetch_peers: ok",
    "fetch_macro: ok",
    "fetch_news: ok",
    "fetch_business_info: ok",
    "extract_10k_business: ok",
    "extract_10k_risks_diff: ok",
    "fetch_annual_history: ok",
    "fetch_insider_activity: ok",
  ],
  sections: [
    section("Quality", QUALITY, "Margins widened for a fifth quarter."),
    section("Earnings", EARNINGS, "Beat the consensus in the latest quarter."),
    section("Valuation", VALUATION),
    section("Peers", [claim("Peers selected for comparison", PEERS.join(", "), undefined, [], "yfinance.peers"), ...peerClaims()]),
    section("Capital Allocation", CAPITAL, "Buybacks do most of the returning."),
    section("Risk Factors", RISK, "Cybersecurity drew the most new paragraphs."),
    section("Macro", MACRO, "Rates eased through the year."),
    section("Insider Activity", INSIDERS, "Routine selling, mostly under plans."),
    section("Business", BUSINESS),
    section("News", NEWS),
  ],
  thesis: {
    headline: "A steady compounder priced a little above its own history.",
    bull: [
      { title: "Margins still widening", text: "Gross margin rose for five quarters.", claim_refs: [{ section: "Quality", index: 1 }] },
      { title: "Cash returns", text: "Shareholder yield is near 3%.", claim_refs: [{ section: "Capital Allocation", index: 7 }] },
    ],
    bear: [
      { title: "Above its own median", text: "The trailing P/E sits above its five-year median.", claim_refs: [{ section: "Valuation", index: 10 }] },
    ],
    changed: [
      { title: "Beat the consensus", text: "The latest quarter beat the estimate going in.", claim_refs: [{ section: "Earnings", index: 0 }] },
    ],
    watch: [
      { title: "Insider selling", text: "Officers and directors sold more than they bought.", claim_refs: [{ section: "Insider Activity", index: 5 }] },
    ],
  },
};

/**
 * The same company as a distressed name: unprofitable with a short runway,
 * so the page leads with cash and risk, and one tool that found nothing,
 * whose section the backend keeps with no claims.
 */
export const DISTRESSED_REPORT = {
  ...REPORT,
  layout_signals: { ...REPORT.layout_signals, is_unprofitable_ttm: true, cash_runway_quarters: 4 },
  tool_calls_audit: REPORT.tool_calls_audit.map((line) =>
    line.startsWith("fetch_insider_activity") ? "fetch_insider_activity: empty" : line,
  ),
  sections: REPORT.sections.map((s) =>
    s.title === "Insider Activity" ? { ...s, confidence: "low", card_narrative: null, claims: [] } : s,
  ),
  thesis: {
    ...REPORT.thesis,
    watch: [{ title: "Runway", text: "Cash covers about four quarters.", claim_refs: [] }],
  },
};

type Report = typeof REPORT;
type Section = Report["sections"][number];

/** A figure moved by `factor`: counts stay whole, the rest keeps four digits. */
function moved(value: number, factor: number, unit: string | undefined): number {
  const next = value * factor;
  return unit === "count" ? Math.round(next) : Number(next.toPrecision(4));
}

/**
 * Another made-up company with ACME's claims and every number moved by
 * `factor`, its history flattened (each step back lifted 3%), so the
 * compare page's lines, bars and growth differ from ACME's. Dates and
 * words stay as they are.
 */
function variant(symbol: string, name: string, factor: number): Report {
  const move = (c: Section["claims"][number]) => {
    const claim = c as { value: unknown; unit?: string; history: Point[] };
    if (typeof claim.value !== "number") return c;
    return {
      ...claim,
      value: moved(claim.value, factor, claim.unit),
      history: claim.history.map((p, i, all) => ({
        ...p,
        value: moved(p.value, factor * (1 + 0.03 * (all.length - 1 - i)), claim.unit),
      })),
    };
  };
  return {
    ...REPORT,
    symbol,
    name,
    sections: REPORT.sections.map((s) => ({ ...s, claims: s.claims.map(move) })),
  };
}

/** ACME's first peer, for the compare page: smaller figures throughout. */
export const PEER_REPORT = variant("BOLT", "Bolt Systems Inc.", 0.8);

const RANGE_DAYS: Record<string, number> = { "60D": 60, "1Y": 250, "5Y": 1250 };

/** Daily closes ending 2026-12-18, drifting up with a wobble: made up.
 *  ACME's path is fixed; another ticker's drifts less and wobbles out of
 *  step, so two lines on one chart don't sit on top of each other. */
export function prices(symbol: string, range: string) {
  const days = RANGE_DAYS[range] ?? 60;
  const other = symbol === "ACME" ? 0 : 1;
  const end = Date.UTC(2026, 11, 18);
  const points = Array.from({ length: days }, (_, i) => {
    const ts = new Date(end - (days - 1 - i) * 86_400_000).toISOString();
    const close = Math.round((170 + i * ((30 - 18 * other) / days) + 6 * Math.sin(i / 5 + 2 * other)) * 100) / 100;
    return { ts, close, volume: 30_000_000 + (i % 7) * 1_000_000 };
  });
  const last = points[points.length - 1];
  const before = points[points.length - 2];
  return {
    ticker: symbol,
    range,
    prices: points,
    latest: {
      ts: last.ts,
      close: last.close,
      delta_abs: Math.round((last.close - before.close) * 100) / 100,
      delta_pct: (last.close - before.close) / before.close,
    },
  };
}
