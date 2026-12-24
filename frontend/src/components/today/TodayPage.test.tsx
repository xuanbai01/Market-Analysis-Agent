import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api";
import { getStoredToken, setStoredToken } from "../../lib/auth";
import { fetchOptionsReport } from "../../lib/options-api";
import { type OptionsReport, OptionsReportSchema } from "../../lib/options-schemas";
import { clearOwnerKey, getOwnerKey, setOwnerKey } from "../../lib/owner";
import { fetchOwnerPositions, fetchScreener } from "../../lib/owner-api";
import { OwnerPositionsSchema } from "../../lib/owner-schemas";
import { RAW_NO_OPTIONS_REPORT, RAW_OPTIONS_REPORT } from "../options/fixture";
import TodayPage from "./TodayPage";

vi.mock("../../lib/options-api", () => ({ fetchOptionsReport: vi.fn() }));
vi.mock("../../lib/owner-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/owner-api")>()),
  fetchOwnerPositions: vi.fn(),
  fetchScreener: vi.fn(),
}));

const BASE = OptionsReportSchema.parse(RAW_OPTIONS_REPORT);

/** The fixture's chain, priced as each ETF: Friday Nov 13's close. */
function etf(symbol: string, overrides: Partial<OptionsReport> = {}): OptionsReport {
  return { ...BASE, symbol, name: `${symbol} Trust`, spot: 600, previous_close: 597, iv30: 0.142, rv20: 0.118, ...overrides };
}

const quote = (mark: number, extra: object = {}) => ({ bid: mark - 0.05, ask: mark + 0.05, mark, iv: null, delta: null, gamma: null, theta: null, vega: null, updated_at: "2026-11-16T15:00:00Z", ...extra });

const POSITIONS = OwnerPositionsSchema.parse({
  as_of: "2026-11-16T15:00:05Z",
  accounts: 1,
  source: "tastytrade",
  groups: [
    {
      underlying: "NVDA", symbol: "NVDA", quote: quote(163.2), expiries: [],
      legs: [{ account: 1, kind: "stock", symbol: "NVDA", quantity: 100, multiplier: 1, average_open: 150, quote: quote(163.2) }],
    },
    {
      underlying: "SPY", symbol: "SPY", quote: quote(671), expiries: ["2026-12-18"],
      legs: [
        {
          account: 1, kind: "put", symbol: "SPY   261218P00650000", expiry: "2026-12-18", strike: 650, quantity: 1, multiplier: 100, average_open: 5,
          quote: quote(4.1, { iv: 0.16, delta: -0.25, gamma: 0.01, theta: -0.15, vega: 0.6 }),
        },
      ],
    },
  ],
  unanalysed: [],
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<TodayPage />} />
          <Route path="/login" element={<div>sign-in page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const card = (symbol: string) => screen.findByRole("region", { name: `${symbol} options` });

beforeEach(() => {
  setStoredToken("shared-secret");
  vi.mocked(fetchOptionsReport).mockImplementation(async (symbol) => etf(symbol));
});

afterEach(() => {
  clearOwnerKey();
  vi.mocked(fetchOptionsReport).mockReset();
  vi.mocked(fetchOwnerPositions).mockReset();
  vi.mocked(fetchScreener).mockReset();
});

describe("TodayPage", () => {
  it("reads SPY, QQQ and IWM untracked: a look at the home page isn't a view of their options pages", async () => {
    renderPage();
    for (const symbol of ["SPY", "QQQ", "IWM"]) await card(symbol);
    expect(vi.mocked(fetchOptionsReport).mock.calls).toEqual([
      ["SPY", { track: false }],
      ["QQQ", { track: false }],
      ["IWM", { track: false }],
    ]);
  });

  it("leads each card with its figures and opens its options page", async () => {
    renderPage();
    const spy = await card("SPY");
    expect(within(spy).getByRole("link", { name: /SPY/ })).toHaveAttribute("href", "/options/SPY");
    expect(within(spy).getByText("S&P 500")).toBeInTheDocument();
    expect(await within(spy).findByTestId("today-price")).toHaveTextContent("$600.00");
    expect(within(spy).getByTestId("today-change")).toHaveTextContent("+0.50% on Nov 13");
    const tiles = within(spy).getByTestId("today-tiles");
    expect(tiles).toHaveTextContent("Implied vol, 30 days14.2%vs 11.8% realized");
    // The same percentile and expected move the options page's tiles show.
    expect(tiles).toHaveTextContent(/IV vs its past\d+(st|nd|rd|th)percentile of the last \d+ sessions/);
    expect(tiles).toHaveTextContent(/Expected move±\d+\.\d%by [A-Z][a-z]{2} \d+/);
    expect(within(spy).getByTestId("today-iv-bars")).toHaveAccessibleName("Implied vol 14.2% against realized 11.8%");
    expect(within(spy).getByTestId("today-summary")).toHaveTextContent(/^30-day IV is 2\.4 points above the 11\.8% SPY moved/);
  });

  it("says a ticker's IV history is still collecting, as IWM's is from its first night", async () => {
    vi.mocked(fetchOptionsReport).mockImplementation(async (symbol) =>
      etf(symbol, symbol === "IWM" ? { history: { points: [], sessions: 0, since: null, percentile: null, rank: null } } : {}),
    );
    renderPage();
    expect(await within(await card("IWM")).findByTestId("today-tiles")).toHaveTextContent("IV vs its past—Collecting: 0 of 63 sessions");
  });

  it("names a missing change rather than showing none", async () => {
    vi.mocked(fetchOptionsReport).mockImplementation(async (symbol) => etf(symbol, { previous_close: null }));
    renderPage();
    expect(await within(await card("QQQ")).findByTestId("today-change")).toHaveTextContent("no previous close to compare");
  });

  it("keeps the other cards when one fails, and says why", async () => {
    vi.mocked(fetchOptionsReport).mockImplementation(async (symbol) =>
      symbol === "QQQ" ? Promise.reject(new ApiError({ status: 503, title: "Yahoo isn't answering" })) : etf(symbol),
    );
    renderPage();
    expect(await within(await card("QQQ")).findByRole("alert")).toHaveTextContent("Yahoo isn't answering");
    expect(await within(await card("SPY")).findByTestId("today-price")).toHaveTextContent("$600.00");
  });

  it("says when there are no usable quotes, as overnight", async () => {
    const none = OptionsReportSchema.parse({ ...RAW_NO_OPTIONS_REPORT, status: "no_usable_quotes" });
    vi.mocked(fetchOptionsReport).mockImplementation(async (symbol) => (symbol === "SPY" ? { ...none, symbol } : etf(symbol)));
    renderPage();
    expect(await within(await card("SPY")).findByTestId("today-unusable")).toHaveTextContent(/no usable option quotes/i);
  });

  it("signs out on a 401", async () => {
    vi.mocked(fetchOptionsReport).mockRejectedValue(new ApiError({ status: 401, title: "Unauthorized" }));
    renderPage();
    expect(await screen.findByText("sign-in page")).toBeInTheDocument();
    expect(getStoredToken()).toBeNull();
  });

  it("reads no positions without the owner key", async () => {
    renderPage();
    await card("SPY");
    expect(screen.queryByTestId("today-positions")).toBeNull();
    expect(fetchOwnerPositions).not.toHaveBeenCalled();
  });

  it("screens the watchlist under the cards with the owner key, and not without it", async () => {
    const { unmount } = renderPage();
    await card("SPY");
    expect(screen.queryByTestId("screener")).toBeNull();
    unmount();
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerPositions).mockResolvedValue(POSITIONS);
    renderPage();
    expect(await screen.findByTestId("screener")).toBeInTheDocument();
  });

  it("with the owner key, sums the positions in a line that opens the page", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerPositions).mockResolvedValue(POSITIONS);
    renderPage();
    const line = await screen.findByTestId("today-positions");
    await waitFor(() => expect(line).toHaveTextContent("2 holdings"));
    // NVDA 100 × 163.20 + SPY 1 × 100 × 4.10; opened at 15,000 + 500.
    expect(within(line).getByTestId("today-positions-worth")).toHaveTextContent("$16,730");
    expect(within(line).getByTestId("today-positions-pnl")).toHaveTextContent("+$1,230");
    expect(within(line).getByRole("link", { name: /positions/i })).toHaveAttribute("href", "/positions");
  });

  it("names a holding a total leaves out for want of a live figure", async () => {
    setOwnerKey("k".repeat(40));
    const unquoted = { ...POSITIONS.groups[1], quote: null, legs: POSITIONS.groups[1].legs.map((leg) => ({ ...leg, quote: null })) };
    vi.mocked(fetchOwnerPositions).mockResolvedValue({ ...POSITIONS, groups: [POSITIONS.groups[0], unquoted] });
    renderPage();
    const line = await screen.findByTestId("today-positions");
    await waitFor(() => expect(within(line).getByTestId("today-positions-worth")).toHaveTextContent("$16,320"));
    expect(line).toHaveTextContent("without SPY");
  });

  it("forgets a refused owner key and drops the line", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerPositions).mockRejectedValue(new ApiError({ status: 403, title: "Forbidden" }));
    renderPage();
    await waitFor(() => expect(getOwnerKey()).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("today-positions")).toBeNull());
  });

  it("says when tastytrade can't be read", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerPositions).mockRejectedValue(new ApiError({ status: 503, title: "tastytrade isn't answering" }));
    renderPage();
    const line = await screen.findByTestId("today-positions");
    await waitFor(() => expect(line).toHaveTextContent("Your positions couldn’t be read: tastytrade isn't answering."));
  });
});
