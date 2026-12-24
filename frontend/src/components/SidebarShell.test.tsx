/**
 * SidebarShell tests — the 2026-11 rewrite, regrouped 2026-12-22 around
 * the trading loop (ADR 0010, amended).
 *
 * Pinned:
 *   1. Navigation is links with real hrefs; actions are buttons.
 *   2. Trade first (Today, Options, the owner's pages), Research last.
 *   3. Active state follows the URL (Today, Options, Compare, the ticker row).
 *   4. Compare names the pair it opens in its accessible name.
 *   5. Watchlist rows open the options page; a row action opens the
 *      research dashboard, another unstars it; an empty list says how
 *      to fill it. No Recent section: search lists recent tickers.
 *   6. Collapsed: labels, group names and empty sections go, accessible
 *      names stay.
 *   7. No dead controls (the old always-disabled Export is gone).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import { SidebarShell, type SidebarShellProps } from "./SidebarShell";

function renderSidebar(overrides: Partial<SidebarShellProps> = {}) {
  const props: SidebarShellProps = {
    collapsed: false,
    onToggleCollapsed: vi.fn(),
    pathname: "/",
    currentTicker: null,
    compare: { a: "AAPL", b: "MSFT" },
    compareHref: "/compare?a=AAPL&b=MSFT",
    optionsHref: "/options/SPY",
    watchlist: [],
    searchShortcut: "Ctrl K",
    onSearch: vi.fn(),
    onUnwatch: vi.fn(),
    onSignOut: vi.fn(),
    ...overrides,
  };
  const utils = render(
    <MemoryRouter>
      <SidebarShell {...props} />
    </MemoryRouter>,
  );
  return { ...utils, props };
}

describe("SidebarShell — navigation", () => {
  it("links the owner's positions only when an owner key is stored", () => {
    const { unmount } = renderSidebar();
    expect(screen.queryByRole("link", { name: "Positions" })).toBeNull();
    unmount();
    renderSidebar({ owner: true, pathname: "/positions" });
    expect(screen.getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/positions");
  });

  it("links the brand mark and Today to the home page", () => {
    renderSidebar();
    expect(
      screen.getByRole("link", { name: /market analysis agent home/i }),
    ).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
  });

  it("opens search from a button that shows the shortcut", () => {
    const { props } = renderSidebar();
    const search = screen.getByRole("button", { name: /search tickers/i });
    expect(search).toHaveTextContent("Ctrl K");
    expect(search).toHaveAttribute("aria-keyshortcuts", "Control+K");
    fireEvent.click(search);
    expect(props.onSearch).toHaveBeenCalledOnce();
  });

  it("groups the pages: Trade at the top, Research at the bottom", () => {
    renderSidebar({ owner: true });
    expect(screen.getByRole("heading", { name: "Trade" })).toBeInTheDocument();
    const main = within(screen.getByRole("navigation", { name: "Main" }));
    expect(main.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Today",
      "Options",
      "Walls",
      "Positions",
      "Trades",
    ]);
    expect(main.getByRole("link", { name: "Walls" })).toHaveAttribute("href", "/walls");
    const research = within(screen.getByRole("navigation", { name: "Research" }));
    expect(research.getByRole("heading", { name: "Research" })).toBeInTheDocument();
    expect(research.getAllByRole("link").map((a) => a.textContent)).toEqual(["Companies", "Compare", "Lenses"]);
    // The research search moved off the home page (Today) to its own page.
    expect(research.getByRole("link", { name: "Companies" })).toHaveAttribute("href", "/research");
  });

  it("Options opens the ticker it's given and is active on any options page", () => {
    const { unmount } = renderSidebar({ optionsHref: "/options/SPY" });
    expect(screen.getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/SPY");
    expect(screen.getByRole("link", { name: "Options" })).not.toHaveAttribute("aria-current");
    unmount();
    renderSidebar({ pathname: "/options/NVDA", optionsHref: "/options/NVDA" });
    expect(screen.getByRole("link", { name: "Options" })).toHaveAttribute("aria-current", "page");
  });

  it("Compare is a link whose name says the pair it opens, without spelling it out", () => {
    renderSidebar();
    const compare = screen.getByRole("link", { name: "Compare AAPL vs MSFT" });
    expect(compare).toHaveAttribute("href", "/compare?a=AAPL&b=MSFT");
    expect(compare).toHaveTextContent(/^Compare$/);
  });

  it("marks Today active on the home page only", () => {
    renderSidebar({ pathname: "/" });
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /^compare/i })).not.toHaveAttribute("aria-current");
  });

  it("marks Compare active on the compare page", () => {
    renderSidebar({ pathname: "/compare" });
    expect(screen.getByRole("link", { name: /^compare/i })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("links to the lenses and marks them active on a lens page", () => {
    renderSidebar({ pathname: "/lens/megacap-capex" });
    const lenses = screen.getByRole("link", { name: "Lenses" });
    expect(lenses).toHaveAttribute("href", "/lens");
    expect(lenses).toHaveAttribute("aria-current", "page");
  });

  it("signs out from a button", () => {
    const { props } = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(props.onSignOut).toHaveBeenCalledOnce();
  });

  it("has no disabled or placeholder controls", () => {
    const { container } = renderSidebar();
    expect(container.querySelector("button:disabled")).toBeNull();
    expect(screen.queryByRole("button", { name: /export/i })).toBeNull();
  });
});

describe("SidebarShell — watchlist", () => {
  it("opens a watched ticker's options page, with its research dashboard a row action away", () => {
    renderSidebar({ watchlist: ["NVDA", "KO"] });
    const section = within(screen.getByRole("region", { name: "Watchlist" }));
    expect(section.getByRole("link", { name: "NVDA" })).toHaveAttribute("href", "/options/NVDA");
    expect(section.getByRole("link", { name: "KO" })).toHaveAttribute("href", "/options/KO");
    expect(section.getByRole("link", { name: "NVDA research dashboard" })).toHaveAttribute(
      "href",
      "/symbol/NVDA",
    );
  });

  it("has no Recent section: search lists recent tickers", () => {
    renderSidebar({ watchlist: ["NVDA"] });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear recent tickers" })).toBeNull();
  });

  it("marks a row current on its options page, and only highlights it on its dashboard", () => {
    const { unmount } = renderSidebar({ pathname: "/options/KO", currentTicker: "KO", watchlist: ["NVDA", "KO"] });
    expect(screen.getByRole("link", { name: "KO" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "NVDA" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
    unmount();
    // The row links to the options page, so on the dashboard it isn't the page on screen.
    renderSidebar({ pathname: "/symbol/KO", currentTicker: "KO", watchlist: ["NVDA", "KO"] });
    const ko = screen.getByRole("link", { name: "KO" });
    expect(ko).not.toHaveAttribute("aria-current");
    expect(ko).toHaveAttribute("data-on-screen", "true");
    expect(screen.getByRole("link", { name: "NVDA" })).not.toHaveAttribute("data-on-screen");
  });

  it("removes a ticker from the watchlist with its row button", () => {
    const { props } = renderSidebar({ watchlist: ["NVDA"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove NVDA from watchlist" }));
    expect(props.onUnwatch).toHaveBeenCalledWith("NVDA");
  });

  it("says how to fill an empty watchlist", () => {
    renderSidebar();
    expect(screen.getByText(/star a ticker's page to pin it here/i)).toBeInTheDocument();
  });
});

describe("SidebarShell — collapsed rail", () => {
  it("drops the text labels but keeps every accessible name", () => {
    renderSidebar({ collapsed: true, watchlist: ["NVDA"] });
    expect(screen.queryByText("Today")).toBeNull();
    expect(screen.queryByText("Ctrl K")).toBeNull();
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute("title", "Today");
    expect(screen.getByRole("button", { name: /search tickers/i })).toHaveAttribute(
      "title",
      "Search (Ctrl K)",
    );
    // Ticker rows stay — as compact symbols.
    expect(screen.getByRole("link", { name: "NVDA" })).toBeInTheDocument();
  });

  it("hides group names, the empty watchlist and row actions", () => {
    const { unmount } = renderSidebar({ collapsed: true, watchlist: ["NVDA"] });
    expect(screen.queryByRole("heading", { name: "Trade" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Research" })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove nvda/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /nvda research/i })).toBeNull();
    unmount();
    renderSidebar({ collapsed: true });
    expect(screen.queryByRole("region", { name: "Watchlist" })).toBeNull();
  });

  it("toggles with a button that reports its state", () => {
    const { props, container } = renderSidebar({ collapsed: true });
    expect(container.querySelector("aside")).toHaveAttribute("data-collapsed", "true");
    const toggle = screen.getByRole("button", { name: "Expand sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(props.onToggleCollapsed).toHaveBeenCalledOnce();
  });

  it("offers to collapse when expanded", () => {
    renderSidebar({ collapsed: false });
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
