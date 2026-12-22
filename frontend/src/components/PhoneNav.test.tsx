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
    watchlist: ["NVDA", "KO"],
    recent: ["SPY"],
    onSearch: vi.fn(),
    onSignOut: vi.fn(),
    onUnwatch: vi.fn(),
    onClearRecent: vi.fn(),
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
  it("puts the places a visitor goes in the bar: Home, Search, Compare, Lenses, More", () => {
    renderNav();
    expect(bar().getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(bar().getByRole("button", { name: "Search tickers" })).toBeInTheDocument();
    expect(bar().getByRole("link", { name: "Compare NVDA vs AAPL" })).toHaveAttribute("href", "/compare?a=NVDA&b=AAPL");
    expect(bar().getByRole("link", { name: "Lenses" })).toBeInTheDocument();
    expect(bar().getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(bar().queryByRole("link", { name: "Positions" })).toBeNull();
  });

  it("puts the owner's pages in the bar when an owner key is stored", () => {
    renderNav({ owner: true });
    expect(bar().getByRole("link", { name: "Positions" })).toHaveAttribute("href", "/positions");
    expect(bar().getByRole("link", { name: "Trades" })).toHaveAttribute("href", "/trades");
    expect(bar().queryByRole("link", { name: "Lenses" })).toBeNull();
  });

  it("marks the page on screen", () => {
    renderNav({ owner: true, pathname: "/positions" });
    expect(bar().getByRole("link", { name: "Positions" })).toHaveAttribute("aria-current", "page");
    expect(bar().getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("opens search from the bar", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "Search tickers" }));
    expect(props.onSearch).toHaveBeenCalledOnce();
  });

  it("opens More: the watchlist, recent tickers and sign out, and the pages not in the bar", () => {
    renderNav({ owner: true, currentTicker: "KO" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    const sheet = within(screen.getByRole("dialog", { name: "More" }));
    expect(sheet.getByRole("link", { name: "Compare NVDA vs AAPL" })).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: "Lenses" })).toBeInTheDocument();
    const watchlist = within(sheet.getByRole("region", { name: "Watchlist" }));
    expect(watchlist.getByRole("link", { name: "NVDA" })).toHaveAttribute("href", "/symbol/NVDA");
    expect(watchlist.getByRole("link", { name: "KO" })).toHaveAttribute("aria-current", "page");
    expect(within(sheet.getByRole("region", { name: "Recent" })).getByRole("link", { name: "SPY" })).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("says so when the watchlist and recent are empty", () => {
    renderNav({ watchlist: [], recent: [] });
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Star a ticker's page to pin it here.");
    expect(screen.getByRole("dialog")).toHaveTextContent("Tickers you open show up here.");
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
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "SPY" }));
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

  it("removes a watchlist ticker and clears recent from the sheet", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove NVDA from watchlist" }));
    expect(props.onUnwatch).toHaveBeenCalledWith("NVDA");
    fireEvent.click(screen.getByRole("button", { name: "Clear recent tickers" }));
    expect(props.onClearRecent).toHaveBeenCalledOnce();
  });

  it("signs out from More", () => {
    const props = renderNav();
    fireEvent.click(bar().getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(props.onSignOut).toHaveBeenCalledOnce();
  });
});
