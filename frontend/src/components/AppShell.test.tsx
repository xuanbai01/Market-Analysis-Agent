/**
 * AppShell tests — the wiring between the URL, the stored ticker lists
 * and the sidebar. The sidebar's own rendering is pinned in
 * SidebarShell.test.tsx; these cover what only the whole shell shows.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router";

import { AppShell } from "./AppShell";
import { WatchlistButton } from "./WatchlistButton";
import { getStoredToken, setStoredToken } from "../lib/auth";
import { getOwnerKey, setOwnerKey } from "../lib/owner";
import { pushRecent } from "../lib/recent";
import { readSidebarCollapsed } from "../lib/sidebar";
import { addToWatchlist, listWatchlist } from "../lib/watchlist";

// The market strip's request stays pending: these tests are about the
// sidebar, and must not reach a real backend.
vi.mock("../lib/api", () => ({ fetchMarketOverview: vi.fn(() => new Promise(() => {})) }));

function SymbolStub() {
  const { ticker = "" } = useParams();
  return (
    <div data-testid="symbol-page">
      {ticker}
      <WatchlistButton ticker={ticker} />
    </div>
  );
}

function OptionsStub() {
  const { ticker = "" } = useParams();
  return <div data-testid="options-page">{ticker}</div>;
}

function BrokenPage(): never {
  throw new Error("bad data shape");
}

function CompareStub() {
  const { search } = useLocation();
  return <div data-testid="compare-page">{search}</div>;
}

function renderShell(path: string) {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<div data-testid="login-page" />} />
          <Route element={<AppShell />}>
            <Route path="/" element={<div data-testid="landing-page" />} />
            <Route path="/symbol/:ticker" element={<SymbolStub />} />
            <Route path="/options/:ticker" element={<OptionsStub />} />
            <Route path="/compare" element={<CompareStub />} />
            <Route path="/broken" element={<BrokenPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const sidebar = () => within(document.getElementById("app-sidebar") as HTMLElement);
const watchlistSection = () => sidebar().getByRole("region", { name: "Watchlist" });

describe("AppShell — sidebar stays in step with the page", () => {
  it("shows a ticker under Watchlist the moment its star is clicked", () => {
    renderShell("/symbol/KO");
    expect(within(watchlistSection()).queryByRole("link", { name: "KO" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add to watchlist" }));
    expect(within(watchlistSection()).getByRole("link", { name: "KO" })).toBeInTheDocument();
  });

  it("empties the page's star when the ticker is removed from the sidebar", () => {
    addToWatchlist("KO");
    renderShell("/symbol/KO");
    expect(screen.getByRole("button", { name: "Remove from watchlist" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove KO from watchlist" }));
    expect(screen.getByRole("button", { name: "Add to watchlist" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(listWatchlist()).toEqual([]);
  });

  it("points Options at SPY, then at the last ticker a page records, then at the one on screen", () => {
    const { unmount } = renderShell("/");
    expect(sidebar().getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/SPY");
    act(() => {
      pushRecent("RIVN");
    });
    expect(sidebar().getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/RIVN");
    unmount();
    renderShell("/symbol/KO");
    expect(sidebar().getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/KO");
    expect(within(screen.getByTestId("phone-nav")).getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/KO");
  });
});

describe("AppShell — navigation", () => {
  it("opens a watched ticker's options page from the sidebar and marks it current", () => {
    addToWatchlist("JPM");
    renderShell("/");
    fireEvent.click(within(watchlistSection()).getByRole("link", { name: "JPM" }));
    expect(screen.getByTestId("options-page")).toHaveTextContent("JPM");
    expect(within(watchlistSection()).getByRole("link", { name: "JPM" })).toHaveAttribute("aria-current", "page");
    expect(sidebar().getByRole("link", { name: "Options" })).toHaveAttribute("aria-current", "page");
  });

  it("opens a searched ticker's options page on Enter, its research dashboard on Shift+Enter", async () => {
    renderShell("/");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    let input = await screen.findByRole("textbox", { name: "Ticker search input" });
    fireEvent.change(input, { target: { value: "amd" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("options-page")).toHaveTextContent("AMD");
    expect(screen.queryByRole("dialog", { name: /ticker search/i })).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    input = await screen.findByRole("textbox", { name: "Ticker search input" });
    fireEvent.change(input, { target: { value: "amd" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByTestId("symbol-page")).toHaveTextContent("AMD");
  });

  // Both navigations are in the DOM here (no CSS hides either): the
  // sidebar from md up, the phone bar below it.
  const phoneBar = () => within(screen.getByTestId("phone-nav"));

  it("offers the ticker on screen against the user's previous one", () => {
    pushRecent("JPM");
    pushRecent("KO");
    renderShell("/symbol/KO");
    // The phone bar offers the same pair.
    expect(phoneBar().getByRole("link", { name: "Compare KO vs JPM" })).toBeInTheDocument();
    const compare = sidebar().getByRole("link", { name: "Compare KO vs JPM" });
    fireEvent.click(compare);
    expect(screen.getByTestId("compare-page")).toHaveTextContent("?a=KO&b=JPM");
  });

  it("keeps the pair on screen while on the compare page", () => {
    pushRecent("NVDA");
    renderShell("/compare?a=AAPL&b=MSFT");
    expect(sidebar().getByRole("link", { name: "Compare AAPL vs MSFT" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(phoneBar().getByRole("link", { name: "Compare AAPL vs MSFT" })).toHaveAttribute("aria-current", "page");
  });

  it("signs out: forgets the token and the owner key and goes to the login page", () => {
    setStoredToken("secret");
    setOwnerKey("k".repeat(40));
    renderShell("/");
    expect(sidebar().getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/positions");
    expect(phoneBar().getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/positions");
    fireEvent.click(sidebar().getByRole("button", { name: "Sign out" }));
    expect(getStoredToken()).toBeNull();
    expect(getOwnerKey()).toBeNull();
    expect(screen.getByTestId("login-page")).toBeInTheDocument();
  });

  it("remembers the collapsed choice", () => {
    renderShell("/");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(readSidebarCollapsed()).toBe(true);
  });

  it("opens the search modal with Ctrl+K", async () => {
    renderShell("/");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: /ticker search/i })).toBeInTheDocument();
  });

  it("shows the market strip above every page", () => {
    renderShell("/symbol/KO");
    const strip = screen.getByRole("region", { name: "Markets" });
    const page = screen.getByTestId("symbol-page");
    expect(strip.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the sidebar working when a page crashes, and recovers on navigation", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    addToWatchlist("JPM");
    renderShell("/broken");
    expect(screen.getByTestId("page-error")).toBeInTheDocument();
    fireEvent.click(within(watchlistSection()).getByRole("link", { name: "JPM" }));
    expect(screen.queryByTestId("page-error")).toBeNull();
    expect(screen.getByTestId("options-page")).toHaveTextContent("JPM");
    consoleError.mockRestore();
  });
});
