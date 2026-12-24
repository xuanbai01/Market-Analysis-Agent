import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api";
import { listRecent } from "../../lib/recent";
import * as api from "../../lib/api";
import { fetchOptionsMacro, fetchOptionsReport } from "../../lib/options-api";
import { OptionsReportSchema } from "../../lib/options-schemas";
import { clearOwnerKey, getOwnerKey, setOwnerKey } from "../../lib/owner";
import { fetchOwnerTrades } from "../../lib/owner-api";
import { OwnerTradesSchema } from "../../lib/owner-schemas";
import { RAW_NO_OPTIONS_REPORT, RAW_OPTIONS_REPORT } from "./fixture";
import OptionsPage from "./OptionsPage";

// The read stays on its way: the page shows the card writing it.
vi.mock("../../lib/options-api", () => ({
  fetchOptionsReport: vi.fn(),
  fetchOptionsChain: vi.fn(),
  fetchOptionsRead: vi.fn(() => new Promise(() => {})),
  fetchOptionsMacro: vi.fn(),
}));

// The owner's reads: the IV history stays on its way; the trades are each test's.
vi.mock("../../lib/owner-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/owner-api")>()),
  fetchIvHistory: vi.fn(() => new Promise(() => {})),
  fetchOwnerTrades: vi.fn(),
}));

const REPORT = OptionsReportSchema.parse(RAW_OPTIONS_REPORT);
const OWNER_KEY = "k".repeat(40);
const MY_TRADES = OwnerTradesSchema.parse({
  synced: true,
  trades: [
    { id: 1, account: 1, date: "2026-11-02", type: "Trade", action: "Buy to Open", instrument_type: "Equity Option", quantity: 2, fees: 2.28 },
    { id: 2, account: 1, date: "2026-11-20", type: "Trade", action: "Sell to Close", instrument_type: "Equity Option", quantity: 2, fees: 0.28 },
  ],
  journal: {
    positions: [
      { id: "1", account: 1, underlying: "NVDA", structure: "long call", legs: [], status: "closed", realized: 120, closed_at: "2026-11-20T15:00:00+00:00" },
    ],
  },
});

function renderPage(path = "/options/nvda", client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/options/:ticker" element={<OptionsPage />} />
          <Route path="/login" element={<div>sign-in page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Five years of made-up closes, rising 0.1% a session.
const CLOSES = Array.from({ length: 1261 }, (_, i) => ({ ts: `day ${i}`, close: 100 * 1.001 ** i, volume: 1 }));

beforeEach(() => {
  vi.spyOn(api, "fetchMarketPrices").mockResolvedValue({
    ticker: "NVDA", range: "5Y", prices: CLOSES, latest: { ts: "day 1260", close: CLOSES[1260].close, delta_abs: 0, delta_pct: 0 },
  });
  vi.spyOn(api, "fetchMarketOverview").mockResolvedValue({
    quotes: [], sentiment: null, generated_at: "2026-12-23T21:00:00Z",
    vol_curve: [
      { symbol: "^VIX9D", label: "VIX9D", tracks: "S&P 500", days: 9, value: 12.75, as_of: "2026-12-23" },
      { symbol: "^VIX", label: "VIX", tracks: "S&P 500", days: 30, value: 15.68, as_of: "2026-12-23" },
    ],
  });
  vi.mocked(fetchOptionsMacro).mockResolvedValue({
    symbol: "SPY", quoted_at: "2026-12-23T16:00:00-05:00", spot: 600, calendar_through: "2027-12-31", unavailable: null,
    events: [{ day: "2027-01-13", kinds: ["cpi"], label: "CPI", implied_move: 0.0087, event_sigma: 0.0109, base_vol: 0.112, method: "before_and_after", refused: null, expiries: [] }],
  });
});

afterEach(() => {
  clearOwnerKey();
  vi.mocked(fetchOwnerTrades).mockReset();
  vi.mocked(fetchOptionsReport).mockReset();
  vi.mocked(fetchOptionsMacro).mockReset();
  vi.restoreAllMocks();
});

describe("OptionsPage", () => {
  it("explains each figure: the close named as such, a sentence and stats per chart, a tip on tap", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    const tiles = await screen.findByTestId("options-tiles");
    expect(tiles).toHaveTextContent("Close");
    expect(tiles).toHaveTextContent("last close");
    expect(tiles).not.toHaveTextContent("Spot");
    expect(screen.getByTestId("options-cone-panel-summary")).toHaveTextContent(/^Options price a ±\d+\.\d% \(\$\d+\.\d\d\) move by/);
    expect(screen.getByTestId("options-cone-panel-stats")).toHaveTextContent(/±\d+\.\d% · \$/);
    expect(screen.getByTestId("options-term-panel-summary")).toHaveTextContent(/At-the-money IV runs from/);
    expect(screen.getByTestId("options-term-panel-stats")).toHaveTextContent("Implied vol, 30 days");
    // A tip is closed until asked for.
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.click(within(tiles).getByRole("button", { name: "About Implied vol, 30 days" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent(/30 days out/);
  });

  it("puts the key stats under the tiles", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    const stats = await screen.findByTestId("options-key-stats");
    expect(screen.getByTestId("options-tiles").compareDocumentPosition(stats)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(stats).getByRole("group", { name: "Implied volatility" })).toBeInTheDocument();
  });

  it("gives a fund its macro events, and a stock none: its report is the event", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, symbol: "SPY", earnings: null });
    const { unmount } = renderPage();
    expect(await screen.findByTestId("options-macro-panel")).toHaveTextContent("CPI");
    expect(vi.mocked(fetchOptionsMacro).mock.calls[0][0]).toBe("NVDA"); // the page's ticker
    unmount();
    vi.mocked(fetchOptionsMacro).mockClear();
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT); // a stock: an earnings block
    renderPage();
    await screen.findByTestId("options-tiles");
    expect(screen.queryByTestId("options-macro-panel")).toBeNull();
    expect(fetchOptionsMacro).not.toHaveBeenCalled();
  });

  it("checks a strategy before it's traded: past moves beside the priced chance, and the report before its expiry", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    const check = await screen.findByTestId("pretrade");
    expect(within(check).getByTestId("pretrade-report")).toHaveTextContent("NVDA reports on Nov 17, before this expiry: options imply a ±7.1% move");
    // Quoted at the close on Fri Nov 13: 19 sessions to Dec 11's close, Thanksgiving out.
    expect(await within(check).findByTestId("pretrade-history")).toHaveTextContent("NVDA's moves across 19 sessions");
    expect(api.fetchMarketPrices).toHaveBeenCalledWith("NVDA", "5Y");
  });

  it("adds the owner's fees and record to the check with the owner key, and reads no trades without it", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    const { unmount } = renderPage();
    await screen.findByTestId("pretrade");
    expect(screen.queryByTestId("pretrade-owner")).toBeNull();
    expect(fetchOwnerTrades).not.toHaveBeenCalled();
    unmount();
    setOwnerKey(OWNER_KEY);
    vi.mocked(fetchOwnerTrades).mockResolvedValue(MY_TRADES);
    renderPage();
    // The builder starts on a long call: one leg, no cap on the profit.
    expect(await screen.findByTestId("pretrade-fees")).toHaveTextContent(
      "About $1.28 to open and close this leg at your average per contract; the most it can make has no limit.",
    );
    expect(screen.getAllByTestId("pretrade-record-row")[0]).toHaveTextContent("Long call1 closed, 100% won, +$120 (few to go by)");
    expect(fetchOwnerTrades).toHaveBeenCalledWith(OWNER_KEY);
  });

  it("drops the owner's trades from memory when the key goes", async () => {
    setOwnerKey(OWNER_KEY);
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    vi.mocked(fetchOwnerTrades).mockResolvedValue(MY_TRADES);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage("/options/nvda", client);
    await screen.findByTestId("pretrade-fees");
    expect(client.getQueryData(["owner-trades"])).toBeDefined();
    act(() => clearOwnerKey()); // a sign-out, or a key refused by another owner panel
    await vi.waitFor(() => expect(client.getQueryCache().find({ queryKey: ["owner-trades"] })).toBeUndefined());
    expect(screen.queryByTestId("pretrade-owner")).toBeNull();
  });

  it("keeps the pre-trade check's report when no strategy can be priced, and reads no trades for it", async () => {
    setOwnerKey(OWNER_KEY);
    const unquoted = { ...REPORT.chain!, rows: REPORT.chain!.rows.map((r) => ({ ...r, call_bid: 0, call_ask: 0, put_bid: 0, put_ask: 0 })) };
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, chain: unquoted });
    renderPage();
    expect(await screen.findByTestId("strategy-unavailable")).toBeInTheDocument();
    const check = await screen.findByTestId("pretrade");
    expect(within(check).getByTestId("pretrade-report")).toHaveTextContent("NVDA reports on Nov 17, before this expiry");
    expect(within(check).getByTestId("pretrade-unpriced")).toBeInTheDocument();
    expect(within(check).getByTestId("pretrade-owner-unpriced")).toHaveTextContent("Your fees and record need a strategy with a price.");
    expect(fetchOwnerTrades).not.toHaveBeenCalled();
  });

  it("forgets an owner key the trades route refuses", async () => {
    setOwnerKey(OWNER_KEY);
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    vi.mocked(fetchOwnerTrades).mockRejectedValue(new ApiError({ status: 403, title: "Forbidden" }));
    renderPage();
    await screen.findByTestId("pretrade");
    await vi.waitFor(() => expect(getOwnerKey()).toBeNull());
    expect(screen.queryByTestId("pretrade-owner")).toBeNull();
  });

  it("reads a fund's macro moves once, for its panel and its strategy's check", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, symbol: "SPY", earnings: null });
    vi.mocked(fetchOptionsMacro).mockResolvedValue({
      symbol: "SPY", quoted_at: "2026-11-13T16:00:00-05:00", spot: 600, calendar_through: "2027-12-31", unavailable: null,
      events: [
        { day: "2026-12-10", kinds: ["cpi"], label: "CPI", implied_move: 0.0087, event_sigma: 0.0109, base_vol: 0.112, method: "before_and_after", refused: null, expiries: [] },
        { day: "2026-12-16", kinds: ["fomc"], label: "FOMC decision", implied_move: 0.011, event_sigma: 0.0138, base_vol: 0.118, method: "before_and_after", refused: null, expiries: [] },
      ],
    });
    renderPage("/options/spy");
    const check = await screen.findByTestId("pretrade");
    const events = await within(check).findAllByTestId("pretrade-event");
    expect(events).toHaveLength(1); // the FOMC decision comes after Dec 11
    expect(events[0]).toHaveTextContent("CPI");
    expect(events[0]).toHaveTextContent("±0.87%");
    expect(await screen.findByTestId("options-macro-panel")).toHaveTextContent("FOMC decision");
    expect(fetchOptionsMacro).toHaveBeenCalledTimes(1);
  });

  it("sets Cboe's indexes beside SPY's term structure, and no one else's", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, symbol: "SPY", earnings: null });
    renderPage("/options/spy");
    expect(await screen.findAllByTestId("options-term-reference")).toHaveLength(2);
    expect(screen.getByTestId("options-term-panel-stats")).toHaveTextContent("VIX9D (Cboe), 9 days12.8%");
  });

  it("shows whole-chain open interest when the daily run has stored some, and not otherwise", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({
      ...REPORT,
      open_interest_history: [{ date: "2026-11-16", call: 9_270_000, put: 8_780_000, call_volume: null, put_volume: null, expiries: 24, listed: 24 }],
    });
    renderPage();
    const panel = await screen.findByTestId("options-oi-history-panel");
    expect(screen.getByTestId("options-oi-history-panel-summary")).toHaveTextContent(/^Across all 24 expiries: 9\.27M calls/);
    expect(screen.getByTestId("options-oi-history-panel-stats")).toHaveTextContent("Sessions recorded1 since Nov 16");
    expect(within(panel).queryByTestId("options-oi-history")).toBeNull(); // one session: no line yet
  });

  it("leaves the open interest history out with nothing stored", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    await screen.findByTestId("options-tiles");
    expect(screen.queryByTestId("options-oi-history-panel")).toBeNull();
  });

  it("calls the price a price, not a close, inside a session", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, at_close: false });
    renderPage();
    const tiles = await screen.findByTestId("options-tiles");
    expect(tiles).toHaveTextContent("Price");
    expect(tiles).toHaveTextContent("15 min delayed");
  });

  it("shows a loading state while the chains are read", async () => {
    let release: (r: typeof REPORT) => void = () => {};
    vi.mocked(fetchOptionsReport).mockReturnValue(new Promise((resolve) => (release = resolve)));
    renderPage();
    expect(screen.getByTestId("options-loading")).toBeInTheDocument();
    release(REPORT);
    await screen.findByTestId("options-asof");
  });

  it("asks for the upper-cased ticker and draws the report", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    await screen.findByTestId("options-asof"); // the title shows before the data; this waits for it
    expect(screen.getByTestId("options-title")).toHaveTextContent("NVDA options");
    expect(fetchOptionsReport).toHaveBeenCalledWith("NVDA");
    expect(screen.getByText("NVIDIA Corporation")).toBeInTheDocument();
    expect(screen.getByTestId("options-asof")).toHaveTextContent(/last close/i);
    expect(screen.getByTestId("options-tiles")).toHaveTextContent("59.5%");
    for (const id of ["options-read-loading", "options-cone", "options-term", "options-earnings", "options-expiry-section", "options-strategy-panel"]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByTestId("options-disclaimer")).toHaveTextContent(/not advice/i);
    expect(screen.getByRole("link", { name: /dashboard/i })).toHaveAttribute("href", "/symbol/NVDA");
  });

  it("ranks today's IV30 once there's history, and says it's collecting before", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    const { unmount } = renderPage();
    expect(await screen.findByTestId("options-tiles")).toHaveTextContent("IV vs its pastⓘ100thpercentile of the last 70 sessions");
    unmount();
    vi.mocked(fetchOptionsReport).mockResolvedValue({
      ...REPORT,
      history: { points: [], sessions: 1, since: "2026-11-13", percentile: null, rank: null },
    });
    renderPage();
    expect(await screen.findByTestId("options-tiles")).toHaveTextContent("Collecting: 1 of 63 sessions");
  });

  it("says there's nothing to rank when today has no IV30, whatever the history", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({
      ...REPORT,
      iv30: null,
      history: { ...REPORT.history, sessions: 70, percentile: null, rank: null },
    });
    renderPage();
    const tiles = await screen.findByTestId("options-tiles");
    expect(tiles).toHaveTextContent("No IV30 today to rank");
    expect(tiles).not.toHaveTextContent("Collecting");
  });

  it("flags an IV30 the backend had to extrapolate", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, iv30_extrapolated: true });
    renderPage();
    expect(await screen.findByTestId("options-tiles")).toHaveTextContent(/extrapolated/i);
  });

  it("says when the quotes are delayed prints from a session", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, at_close: false, quoted_at: "2026-11-16T10:45:00-05:00" });
    renderPage();
    expect(await screen.findByTestId("options-asof")).toHaveTextContent(/15 minutes delayed/i);
  });

  it("leaves out a panel whose chart has nothing to draw", async () => {
    const earnings = { ...REPORT.earnings!, past: [], implied_move: null, implied_move_usd: null, next_date: null, refused: null };
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, expiries: REPORT.expiries.slice(0, 1), earnings });
    renderPage();
    await screen.findByTestId("options-tiles");
    for (const title of ["Expected move, one standard deviation", "Term structure: at-the-money IV", "Earnings"]) {
      expect(screen.queryByText(title)).toBeNull();
    }
    expect(screen.getByText("One expiry")).toBeInTheDocument();
  });

  it("says when a symbol lists no options", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(OptionsReportSchema.parse(RAW_NO_OPTIONS_REPORT));
    renderPage();
    expect(await screen.findByTestId("options-empty")).toHaveTextContent("NVDA lists no options");
    expect(screen.queryByTestId("options-cone")).toBeNull();
  });

  it("says when nothing can be priced", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, status: "no_usable_quotes", expiries: [], chain: null });
    renderPage();
    expect(await screen.findByTestId("options-empty")).toHaveTextContent(/no two-sided quotes/i);
  });

  it("keeps the key stats when nothing can be priced: the stock's day and the stored totals don't need the chain (#192's review)", async () => {
    const stock = { open: 160, day_low: 158, day_high: 163, volume: 1_000_000, average_volume: 2_000_000, year_low: 90, year_high: 210, dividend_yield: 0.001 };
    vi.mocked(fetchOptionsReport).mockResolvedValue({ ...REPORT, status: "no_usable_quotes", expiries: [], chain: null, iv30: null, stock });
    renderPage();
    const stats = await screen.findByTestId("options-key-stats");
    expect(within(stats).getByRole("group", { name: "The stock" })).toBeInTheDocument();
    expect(within(stats).getByTestId("key-iv30")).toHaveTextContent("—");
  });

  it("sends a stale sign-in back to the sign-in page", async () => {
    vi.mocked(fetchOptionsReport).mockRejectedValue(new ApiError({ status: 401, title: "Unauthorized" }));
    renderPage();
    expect(await screen.findByText("sign-in page")).toBeInTheDocument();
  });

  it("shows the error when the data is unavailable, and records no recent ticker", async () => {
    vi.mocked(fetchOptionsReport).mockRejectedValue(new ApiError({ status: 503, title: "Option data is unavailable" }));
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(listRecent()).toEqual([]);
  });

  it("stars the ticker, links its research dashboard and records it as recent once the report is in", async () => {
    vi.mocked(fetchOptionsReport).mockResolvedValue(REPORT);
    renderPage();
    await screen.findByTestId("options-asof");
    expect(screen.getByRole("button", { name: "Add to watchlist" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Research dashboard" })).toHaveAttribute("href", "/symbol/NVDA");
    expect(listRecent()).toEqual(["NVDA"]);
  });
});
