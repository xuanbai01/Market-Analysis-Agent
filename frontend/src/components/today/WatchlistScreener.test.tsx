import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api";
import { clearOwnerKey, getOwnerKey, setOwnerKey } from "../../lib/owner";
import { fetchScreener } from "../../lib/owner-api";
import { type Screener, ScreenerSchema } from "../../lib/owner-schemas";
import { addToWatchlist, removeFromWatchlist, listWatchlist } from "../../lib/watchlist";
import { WatchlistScreener } from "./WatchlistScreener";

vi.mock("../../lib/owner-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/owner-api")>()),
  fetchScreener: vi.fn(),
}));

const KEY = "k".repeat(40);

const metrics = (iv30: number, rank: number | null, hv30: number) => ({
  iv_index: iv30, iv30, iv_rank: rank, iv_percentile: rank, hv30, hv60: hv30, hv90: hv30, updated_at: null,
});

const SCREEN: Screener = ScreenerSchema.parse({
  as_of: "2026-12-23T15:00:00Z",
  rows: [
    { symbol: "NVDA", metrics: metrics(0.5, 0.62, 0.4), expected_move_30d: 0.143, next_report: "2027-01-28", report_time: "AMC", report_estimated: true, days_to_report: 36 },
    { symbol: "KO", metrics: metrics(0.18, 0.15, 0.2), expected_move_30d: 0.052, next_report: "2027-02-10", report_time: "BMO", report_estimated: false, days_to_report: 49 },
  ],
  missing: ["ZZZZ"],
  source: "tastytrade",
});

function renderScreener() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WatchlistScreener ownerKey={KEY} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rows = () => screen.getAllByTestId("screener-row").map((r) => r.getAttribute("data-symbol"));

beforeEach(() => {
  setOwnerKey(KEY);
  for (const t of ["NVDA", "KO", "ZZZZ"]) addToWatchlist(t);
  vi.mocked(fetchScreener).mockResolvedValue(SCREEN);
});

afterEach(() => {
  for (const t of listWatchlist()) removeFromWatchlist(t);
  clearOwnerKey();
  vi.mocked(fetchScreener).mockReset();
});

describe("WatchlistScreener", () => {
  it("reads the watchlist from tastytrade in one call", async () => {
    renderScreener();
    await screen.findAllByTestId("screener-row");
    expect(vi.mocked(fetchScreener).mock.calls).toEqual([[KEY, ["NVDA", "KO", "ZZZZ"]]]);
  });

  it("gives each ticker its figures, a link to its options page, and the rank as a bar", async () => {
    renderScreener();
    const [nvda] = await screen.findAllByTestId("screener-row");
    expect(within(nvda).getByRole("link", { name: "NVDA" })).toHaveAttribute("href", "/options/NVDA");
    expect(nvda).toHaveTextContent("50.0%"); // IV30
    expect(nvda).toHaveTextContent("+10.0 pts"); // over HV30
    expect(nvda).toHaveTextContent("±14.3%");
    expect(nvda).toHaveTextContent("Jan 28 · 36 days · after the close · est.");
    expect(within(nvda).getByRole("img", { name: "IV rank 62%" })).toBeInTheDocument();
  });

  it("names a ticker tastytrade sent nothing for, and says what the figures are", async () => {
    renderScreener();
    expect(await screen.findByTestId("screener-missing")).toHaveTextContent("tastytrade sent nothing for ZZZZ");
    expect(screen.getByTestId("screener-summary")).toHaveTextContent("IV30 is above HV30 for 1 of 2; NVDA reports next, in 36 days (Jan 28).");
    // IV30 here is tastytrade's own, not the options page's at-the-money one.
    expect(screen.getByTestId("screener-note")).toHaveTextContent("IV30 here is tastytrade’s own measure");
  });

  it("sorts by a column on a click, and back the other way on another", async () => {
    renderScreener();
    await screen.findAllByTestId("screener-row");
    expect(rows()).toEqual(["NVDA", "KO"]);
    const rank = screen.getByRole("button", { name: /IV rank/ });
    fireEvent.click(rank);
    expect(rows()).toEqual(["NVDA", "KO"]);
    expect(rank.closest("th")).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(rank);
    expect(rows()).toEqual(["KO", "NVDA"]);
    expect(rank.closest("th")).toHaveAttribute("aria-sort", "ascending");
  });

  it("asks for a star when the watchlist is empty, and reads nothing", async () => {
    for (const t of listWatchlist()) removeFromWatchlist(t);
    renderScreener();
    expect(screen.getByTestId("screener-empty")).toHaveTextContent(/star a ticker/i);
    expect(fetchScreener).not.toHaveBeenCalled();
  });

  it("reads only the first 40 starred, and says so", async () => {
    for (let i = 0; i < 45; i++) addToWatchlist(`T${i}`);
    renderScreener();
    await screen.findAllByTestId("screener-row");
    expect(vi.mocked(fetchScreener).mock.calls[0][1]).toHaveLength(40);
    expect(screen.getByTestId("screener-capped")).toHaveTextContent("the first 40");
  });

  it("forgets a refused owner key", async () => {
    vi.mocked(fetchScreener).mockRejectedValue(new ApiError({ status: 403, title: "Forbidden" }));
    renderScreener();
    await waitFor(() => expect(getOwnerKey()).toBeNull());
  });

  it("says when tastytrade can't be read", async () => {
    vi.mocked(fetchScreener).mockRejectedValue(new ApiError({ status: 503, title: "tastytrade answered 503" }));
    renderScreener();
    expect(await screen.findByRole("alert")).toHaveTextContent("tastytrade answered 503");
  });
});
