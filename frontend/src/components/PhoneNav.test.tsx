import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import { PhoneNav, type PhoneNavProps } from "./PhoneNav";

function renderNav(over: Partial<PhoneNavProps> = {}) {
  const props: PhoneNavProps = {
    pathname: "/",
    currentTicker: null,
    compare: { a: "NVDA", b: "AAPL" },
    compareHref: "/compare?a=NVDA&b=AAPL",
    optionsHref: "/options/SPY",
    watchlist: ["NVDA", "KO"],
    onSearch: vi.fn(),
    onSignOut: vi.fn(),
    onUnwatch: vi.fn(),
    owner: false,
    ...over,
  };
  render(
    <MemoryRouter>
      <PhoneNav {...props} />
    </MemoryRouter>,
  );
  return props;
}

const bar = () => within(screen.getByTestId("phone-nav"));

describe("PhoneNav", () => {
  it("puts the trading loop in the bar: Today, Options, Search, Compare, More", () => {
    renderNav();
    expect(bar().getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
    expect(bar().getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/SPY");
    expect(bar().getByRole("button", { name: "Search tickers" })).toBeInTheDocument();
    expect(bar().getByRole("link", { name: "Compare NVDA vs AAPL" })).toHaveAttribute("href", "/compare?a=NVDA&b=AAPL");
    expect(bar().getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(bar().queryByRole("link", { name: "Lenses" })).toBeNull();
    expect(bar().queryByRole("link", { name: "Positions" })).toBeNull();
  });

  it("puts Positions in the bar when an owner key is stored, and Trades and Compare in More", () => {
    renderNav({ owner: true });
    expect(bar().getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/positions");
    expect(bar().queryByRole("link", { name: "Trades" })).toBeNull();
    expect(bar().queryByRole("link", { name: /^compare/i })).toBeNull();
  });

  it("marks Options on any options page", () => {
    renderNav({ pathname: "/options/NVDA", optionsHref: "/options/NVDA" });
    expect(bar().getByRole("link", { name: "Options" })).toHaveAttribute("aria-current", "page");
  });

  it("marks the page on screen", () => {
    renderNav({ owner: true, pathname: "/positions" });
    expect(bar().getByRole("link", { name: "Positions" })).toHaveAttribute("aria-current", "page");
    expect(bar().getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("opens search from the bar", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "Search tickers" }));
    expect(props.onSearch).toHaveBeenCalledOnce();
  });

  it("opens More: the pages not in the bar by group, the watchlist and sign out", () => {
    renderNav({ owner: true, currentTicker: "KO", pathname: "/options/KO" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    const sheet = within(screen.getByRole("dialog", { name: "More" }));
    expect(within(sheet.getByRole("navigation", { name: "Trade" })).getByRole("link", { name: "Trades" })).toHaveAttribute("href", "/trades");
    const research = within(sheet.getByRole("navigation", { name: "Research" }));
    expect(research.getByRole("link", { name: "Compare NVDA vs AAPL" })).toBeInTheDocument();
    expect(research.getByRole("link", { name: "Lenses" })).toHaveAttribute("href", "/lens");
    expect(research.getByRole("link", { name: "Companies" })).toHaveAttribute("href", "/research");
    const watchlist = within(sheet.getByRole("region", { name: "Watchlist" }));
    expect(watchlist.getByRole("link", { name: "NVDA" })).toHaveAttribute("href", "/options/NVDA");
    expect(watchlist.getByRole("link", { name: "NVDA research dashboard" })).toHaveAttribute("href", "/symbol/NVDA");
    expect(watchlist.getByRole("link", { name: "KO" })).toHaveAttribute("aria-current", "page");
    expect(sheet.queryByRole("region", { name: "Recent" })).toBeNull();
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("doesn't mark a row current on the dashboard, where it links elsewhere", () => {
    renderNav({ currentTicker: "KO", pathname: "/symbol/KO" });
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    const ko = within(screen.getByRole("region", { name: "Watchlist" })).getByRole("link", { name: "KO" });
    expect(ko).not.toHaveAttribute("aria-current");
    expect(ko).toHaveAttribute("data-on-screen", "true");
  });

  it("keeps Walls and Lenses in More without an owner key, but not Trades", () => {
    renderNav({ pathname: "/walls" });
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    const sheet = within(screen.getByRole("dialog", { name: "More" }));
    const trade = within(sheet.getByRole("navigation", { name: "Trade" }));
    expect(trade.getByRole("link", { name: "Walls" })).toHaveAttribute("aria-current", "page");
    expect(trade.queryByRole("link", { name: "Trades" })).toBeNull();
    expect(sheet.getByRole("link", { name: "Lenses" })).toBeInTheDocument();
  });

  it("says how to fill an empty watchlist", () => {
    renderNav({ watchlist: [] });
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Star a ticker's page to pin it here.");
  });

  it("closes More on Escape, on the close button, on the backdrop and on a link, giving focus back", () => {
    renderNav();
    const more = bar().getByRole("button", { name: "More" });
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(more).toHaveFocus();

    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(more);
    fireEvent.click(screen.getByTestId("phone-more-backdrop"));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(more);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "NVDA" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Tab inside the open sheet, which the More button points at", () => {
    renderNav();
    const more = bar().getByRole("button", { name: "More" });
    expect(more).not.toHaveAttribute("aria-controls");
    fireEvent.click(more);
    const sheet = screen.getByRole("dialog");
    expect(more).toHaveAttribute("aria-controls", sheet.id);
    const close = screen.getByRole("button", { name: "Close" });
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(signOut).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(close).toHaveFocus();
    // Focus that got behind the sheet is brought back in.
    more.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(close).toHaveFocus();
  });

  it("removes a watchlist ticker from the sheet", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove NVDA from watchlist" }));
    expect(props.onUnwatch).toHaveBeenCalledWith("NVDA");
  });

  it("signs out from More", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(props.onSignOut).toHaveBeenCalledOnce();
  });
});
