import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api";
import { clearOwnerKey, getOwnerKey, setOwnerKey } from "../../lib/owner";
import { fetchHeldToExpiry, fetchOwnerTrades, fetchOwnerTradesCsv } from "../../lib/owner-api";
import { HeldToExpirySchema, type OwnerTrades, OwnerTradesSchema } from "../../lib/owner-schemas";
import TradesPage from "./TradesPage";

vi.mock("../../lib/owner-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/owner-api")>()),
  fetchOwnerTrades: vi.fn(),
  fetchOwnerTradesCsv: vi.fn(),
  fetchHeldToExpiry: vi.fn(),
}));

const TRADES: OwnerTrades = OwnerTradesSchema.parse({
  synced: true,
  trades: [
    { id: 3, account: 1, executed_at: "2026-11-13T15:30:00Z", action: "Buy to Close", symbol: "NVDA  261218C00175000", underlying: "NVDA", quantity: 1, price: 1.2, fees: 1.1, net_value: -121.1 },
    { id: 2, account: 1, executed_at: "2026-10-01T15:30:00Z", action: "Sell to Open", symbol: "NVDA  261218C00175000", underlying: "NVDA", quantity: 1, price: 4.8, fees: 1.14, net_value: 478.86 },
    { id: 1, account: 1, executed_at: "2026-09-01T15:30:00Z", action: "Buy to Open", symbol: "SPY   261218P00640000", underlying: "SPY", quantity: 2, price: 6.1, fees: 2.2, net_value: -1222.2 },
  ],
  journal: {
    positions: [
      {
        id: "order-1", account: 1, underlying: "SPY", structure: "long put", status: "open", opened_at: "2026-09-01T15:30:00+00:00",
        legs: [{ symbol: "SPY   261218P00640000", kind: "put", expiry: "2026-12-18", strike: 640, quantity: 2, closed: 0 }],
        open_cash: -1222.2, fees: 2.2, transactions: [1],
      },
      {
        id: "order-2", account: 1, underlying: "NVDA", structure: "short call", status: "closed", ended_by: "closed",
        opened_at: "2026-10-01T15:30:00+00:00", closed_at: "2026-11-13T15:30:00+00:00", days_held: 43,
        legs: [{ symbol: "NVDA  261218C00175000", kind: "call", expiry: "2026-12-18", strike: 175, quantity: -1, closed: 1 }],
        open_cash: 478.86, close_cash: -121.1, fees: 2.24, realized: 357.76, transactions: [2, 3],
      },
    ],
    months: [{ month: "2026-11", realized: 357.76 }],
    underlyings: [{ underlying: "NVDA", realized: 357.76 }],
    totals: { realized: 357.76, closed: 1, profitable: 1, average_days: 43, fees: 2.24 }, // the closed position's own
    unmatched: [{ id: 99, date: "2026-08-01", symbol: "NVDA", reason: "nothing open to close: it may come from before the copy starts" }],
  },
});

/** The transactions table sits on its own tab; the journal opens first. */
async function showTransactions() {
  fireEvent.click(await screen.findByTestId("trades-tab-transactions"));
  return screen.getByTestId("trades-table");
}

let client: QueryClient;

function renderPage() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TradesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(fetchHeldToExpiry).mockResolvedValue(HeldToExpirySchema.parse({}));
});

afterEach(() => {
  clearOwnerKey();
  vi.mocked(fetchHeldToExpiry).mockReset();
  vi.mocked(fetchOwnerTrades).mockReset();
  vi.mocked(fetchOwnerTradesCsv).mockReset();
});

describe("TradesPage", () => {
  it("asks for the owner key first", () => {
    renderPage();
    expect(screen.getByTestId("owner-unlock")).toBeInTheDocument();
    expect(fetchOwnerTrades).not.toHaveBeenCalled();
  });

  it("lists the trades newest first, signed, and filters by underlying", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    renderPage();
    const table = await showTransactions();
    const rows = table.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Buy to Close");
    expect(rows[0]).toHaveTextContent("−$121.10"); // to the cent, like the fees beside it
    expect(rows[1]).toHaveTextContent("+$478.86");
    expect(screen.getByTestId("trades-status")).toHaveTextContent("3 trades · a copy stored encrypted");
    fireEvent.change(screen.getByTestId("trades-underlying-filter"), { target: { value: "SPY" } });
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  });

  it("opens on the journal: what closed, each closed position, the months, the positions", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    renderPage();
    await screen.findByTestId("journal-summary");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("+$358");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("1 position closed");
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("100%");
    expect(screen.getByTestId("summary-fees")).toHaveTextContent("$2");
    expect(screen.getByTestId("summary-held")).toHaveTextContent("43 days");
    expect(screen.getAllByTestId("closed-bar")).toHaveLength(1); // the open SPY put isn't drawn
    expect(screen.getAllByTestId("realized-bar")).toHaveLength(1);
    const rows = screen.getAllByTestId("journal-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("NVDA"); // newest opened first
    expect(rows[0]).toHaveTextContent("short call");
    expect(rows[0]).toHaveTextContent("closed");
    expect(rows[0]).toHaveTextContent("43 days");
    expect(rows[0]).toHaveTextContent("+$357.76");
    expect(rows[1]).toHaveTextContent("open");
    expect(screen.queryByTestId("trades-table")).toBeNull();
  });

  it("puts the positions closed early beside holding them to expiry, with the owner key", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    vi.mocked(fetchHeldToExpiry).mockResolvedValue(
      HeldToExpirySchema.parse({
        positions: [{ id: "order-2", underlying: "NVDA", expiry: "2026-12-18", closed_on: "2026-11-13", settle: 178, realized: 357.76, held: 178.86 }],
      }),
    );
    renderPage();
    const rows = await screen.findAllByTestId("held-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("NVDA short call");
    expect(fetchHeldToExpiry).toHaveBeenCalledWith("k".repeat(40));
  });

  it("forgets a key the comparison is refused with", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    vi.mocked(fetchHeldToExpiry).mockRejectedValue(new ApiError({ status: 403, title: "This needs the owner key." }));
    renderPage();
    expect(await screen.findByTestId("owner-unlock")).toBeInTheDocument();
    expect(getOwnerKey()).toBeNull();
    await waitFor(() => expect(client.getQueryData(["owner-held-to-expiry"])).toBeUndefined());
  });

  it("opens a position to its legs and the fills behind it", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    renderPage();
    const [nvda] = await screen.findAllByTestId("journal-row");
    fireEvent.click(within(nvda).getByRole("button", { name: /NVDA short call/ }));
    const detail = screen.getByTestId("journal-detail");
    expect(detail).toHaveTextContent("1 short Dec 18 $175 call");
    expect(detail).toHaveTextContent("Sell to Open");
    expect(detail).toHaveTextContent("Buy to Close");
  });

  it("filters the journal by open or closed, and by underlying", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    renderPage();
    await screen.findAllByTestId("journal-row");
    fireEvent.change(screen.getByTestId("journal-status-filter"), { target: { value: "open" } });
    expect(screen.getAllByTestId("journal-row")).toHaveLength(1);
    expect(screen.getByTestId("journal-row")).toHaveTextContent("SPY");
    fireEvent.change(screen.getByTestId("journal-status-filter"), { target: { value: "all" } });
    fireEvent.change(screen.getByTestId("trades-underlying-filter"), { target: { value: "NVDA" } });
    expect(screen.getAllByTestId("journal-row")).toHaveLength(1);
    expect(screen.getByTestId("journal-row")).toHaveTextContent("NVDA");
  });

  it("shows the picked underlying's own figures in the tiles and both charts, and every one's under All", async () => {
    // The server builds each underlying's months and totals as it builds the
    // whole journal's: a partly closed position's fees and a close in parts
    // can't be added up here from the positions.
    const aaplCall = "AAPL  261218C00230000";
    const twoTickers = OwnerTradesSchema.parse({
      ...TRADES,
      trades: [
        ...TRADES.trades,
        { id: 5, account: 1, executed_at: "2026-10-06T15:30:00Z", action: "Sell to Close", symbol: aaplCall, underlying: "AAPL", quantity: 1, price: 2.0, fees: 1, net_value: 199 },
        { id: 4, account: 1, executed_at: "2026-10-01T15:30:00Z", action: "Buy to Open", symbol: aaplCall, underlying: "AAPL", quantity: 1, price: 3.18, fees: 1, net_value: -319 },
      ],
      journal: {
        ...TRADES.journal,
        positions: [
          ...TRADES.journal.positions,
          {
            id: "order-3", account: 1, underlying: "AAPL", structure: "long call", status: "closed", ended_by: "closed",
            opened_at: "2026-10-01T15:30:00+00:00", closed_at: "2026-10-06T15:30:00+00:00", opened_on: "2026-10-01", closed_on: "2026-10-06", days_held: 5,
            legs: [{ symbol: aaplCall, kind: "call", expiry: "2026-12-18", strike: 230, quantity: 1, closed: 1 }],
            open_cash: -319, close_cash: 199, fees: 2, realized: -120, transactions: [4, 5],
          },
        ],
        months: [{ month: "2026-10", realized: -120 }, { month: "2026-11", realized: 357.76 }],
        underlyings: [
          { underlying: "AAPL", realized: -120, months: [{ month: "2026-10", realized: -120 }], totals: { realized: -120, closed: 1, profitable: 0, average_days: 5, fees: 2 } },
          { underlying: "NVDA", realized: 357.76, months: [{ month: "2026-11", realized: 357.76 }], totals: { realized: 357.76, closed: 1, profitable: 1, average_days: 43, fees: 2.24 } },
        ],
        totals: { realized: 237.76, closed: 2, profitable: 1, average_days: 24, fees: 4.24 },
        // A row the journal couldn't match, on one of the AAPL trades.
        unmatched: [{ id: 5, date: "2026-10-06", symbol: aaplCall, reason: "nothing open to close" }],
      },
    });
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(twoTickers);
    renderPage();
    await screen.findAllByTestId("journal-row");
    const pick = (value: string) => fireEvent.change(screen.getByTestId("trades-underlying-filter"), { target: { value } });

    expect(screen.getByTestId("summary-realized")).toHaveTextContent("+$238");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("2 positions closed");
    expect(screen.getAllByTestId("closed-bar")).toHaveLength(2);
    expect(screen.getAllByTestId("realized-bar")).toHaveLength(2);
    expect(screen.getByTestId("scorecard")).toHaveTextContent("2 positions closed in full");
    expect(screen.getByRole("tab", { name: "Ticker" })).toBeInTheDocument(); // two tickers to group by
    expect(screen.getByTestId("habit-exits")).toHaveTextContent("All 2 positions were closed before expiry (+$238).");
    expect(screen.getByTestId("stat-largest-loss")).toHaveTextContent("−$120");

    pick("NVDA");
    expect(screen.getByTestId("scorecard")).toHaveTextContent("1 position closed in full");
    expect(screen.queryByRole("tab", { name: "Ticker" })).toBeNull();
    expect(screen.getAllByTestId("group-row")).toHaveLength(1);
    expect(screen.getByTestId("stat-largest-loss")).toHaveTextContent("none");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("+$358");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("1 position closed");
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("100%");
    expect(screen.getByTestId("summary-held")).toHaveTextContent("43 days");
    expect(screen.getAllByTestId("closed-bar").map((b) => b.getAttribute("data-id"))).toEqual(["order-2"]);
    expect(screen.getAllByTestId("realized-bar")).toHaveLength(1);

    expect(screen.queryByTestId("journal-unmatched")).toBeNull(); // AAPL's row, not NVDA's

    pick("AAPL");
    expect(screen.getByTestId("journal-unmatched")).toHaveTextContent("nothing open to close");
    expect(screen.getByTestId("summary-realized")).toHaveTextContent("−$120");
    expect(screen.getByTestId("summary-win-rate")).toHaveTextContent("0%");
    expect(screen.getAllByTestId("closed-bar").map((b) => b.getAttribute("data-id"))).toEqual(["order-3"]);

    // SPY holds only an open put: nothing closed to show, and no empty charts.
    pick("SPY");
    expect(screen.getByTestId("journal-summary")).toHaveTextContent("Nothing closed yet.");
    expect(screen.queryByTestId("scorecard")).toBeNull();
    expect(screen.queryByTestId("what-works")).toBeNull();
    expect(screen.queryByTestId("habits")).toBeNull();
    expect(screen.queryByTestId("closed-bar")).toBeNull();
    expect(screen.queryByTestId("realized-bar")).toBeNull();
    expect(screen.getAllByTestId("journal-row")).toHaveLength(1);
    expect(screen.queryByText(/all underlyings/i)).toBeNull();
  });

  it("names what couldn't be matched", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    renderPage();
    const note = await screen.findByTestId("journal-unmatched");
    expect(note).toHaveTextContent("1 transaction isn't in the journal");
    expect(note).toHaveTextContent("nothing open to close");
  });

  it("shows a fractional quantity as it is, as the CSV does", async () => {
    setOwnerKey("k".repeat(40));
    const half = { ...TRADES.trades[2], id: 9, symbol: "SPY", quantity: 0.5 };
    vi.mocked(fetchOwnerTrades).mockResolvedValue({ ...TRADES, trades: [half] });
    renderPage();
    const table = await showTransactions();
    expect(table.querySelector("tbody tr")).toHaveTextContent(/SPY\s*0\.5/);
  });

  it("says when the copy couldn't be updated, and why", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue({ ...TRADES, synced: false, reason: "tastytrade answered 503" });
    renderPage();
    expect(await screen.findByTestId("trades-status")).toHaveTextContent("not updated this visit: tastytrade answered 503");
  });

  it("says the copy needs its key when the server has none", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockRejectedValue(new ApiError({ status: 503, title: "the trade copy's key isn't set on the server" }));
    renderPage();
    expect(await screen.findByTestId("trades-no-vault")).toHaveTextContent("OWNER_VAULT_KEY");
  });

  it("gives the server's reason when the copy doesn't open", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockRejectedValue(new ApiError({ status: 503, title: "a stored trade doesn't open with this key" }));
    renderPage();
    expect(await screen.findByTestId("trades-vault-error")).toHaveTextContent("doesn't open with this key");
    expect(screen.queryByTestId("trades-no-vault")).toBeNull();
  });

  it("forgets a refused key, and the trades with it", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockRejectedValue(new ApiError({ status: 403, title: "This needs the owner key." }));
    renderPage();
    expect(await screen.findByTestId("owner-unlock")).toBeInTheDocument();
    expect(getOwnerKey()).toBeNull();
    await waitFor(() => expect(client.getQueryData(["owner-trades"])).toBeUndefined());
  });

  it("signs out on a 401 from the download, as the list does", async () => {
    localStorage.setItem("market-agent.auth-token", "stale");
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    vi.mocked(fetchOwnerTradesCsv).mockRejectedValue(new ApiError({ status: 401, title: "Sign in again." }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(localStorage.getItem("market-agent.auth-token")).toBeNull());
    expect(getOwnerKey()).toBeNull(); // signing out clears the owner key too
  });

  it("forgets a key the download is refused with", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    vi.mocked(fetchOwnerTradesCsv).mockRejectedValue(new ApiError({ status: 403, title: "This needs the owner key." }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    expect(await screen.findByTestId("owner-unlock")).toBeInTheDocument();
    expect(getOwnerKey()).toBeNull();
  });

  it("doesn't call an unreachable copy empty", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(OwnerTradesSchema.parse({ trades: [], synced: false, reason: "tastytrade didn't answer" }));
    renderPage();
    expect(await screen.findByTestId("trades-empty")).toHaveTextContent("Nothing is stored yet, and tastytrade couldn't be read this visit.");
  });

  it("downloads the CSV with the owner key", async () => {
    setOwnerKey("k".repeat(40));
    vi.mocked(fetchOwnerTrades).mockResolvedValue(TRADES);
    vi.mocked(fetchOwnerTradesCsv).mockResolvedValue(new Blob(["id\n"], { type: "text/csv" }));
    const created = vi.fn(() => "blob:x");
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    // The link is clicked while in the page: some browsers ignore a detached one.
    const attached: boolean[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      attached.push(document.body.contains(this));
    });
    renderPage();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(attached).toEqual([true]);
    expect(document.querySelector('a[download="trades.csv"]')).toBeNull(); // and taken out after
    click.mockRestore();
    expect(revoked).not.toHaveBeenCalled(); // not at once: Safari would cancel the save
    vi.advanceTimersByTime(1000);
    expect(revoked).toHaveBeenCalledWith("blob:x");
    vi.useRealTimers();
    expect(fetchOwnerTradesCsv).toHaveBeenCalledWith("k".repeat(40));
  });
});
