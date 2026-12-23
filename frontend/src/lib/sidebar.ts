/**
 * sidebar — the pure rules behind the app's navigation (the sidebar and
 * the phone bar), kept out of the components so each one is tested on
 * its own.
 *
 * The navigation follows the trading loop first (ADR 0010, amended
 * 2026-12-22): Trade, then the watchlist, then Research. These helpers
 * decide which ticker Options and Compare open, and whether the user
 * wants the sidebar collapsed. Recent tickers live in the search modal.
 */
import { POPULAR_TICKERS } from "./popular-tickers";
import { ROUTES } from "./routes";

/** What Options opens for someone who hasn't opened a ticker yet. */
export const DEFAULT_OPTIONS_TICKER = "SPY";

const COLLAPSED_KEY = "market-agent.sidebar-collapsed";

export interface ComparePair {
  a: string;
  b: string;
}

/**
 * The pair the sidebar's Compare link opens.
 *
 * ``a`` is the ticker on screen when there is one, else the most recent,
 * else the first watched. ``b`` is the next distinct ticker from recent,
 * then watchlist, then the popular list — so Compare always has two
 * names, and the user's own tickers win over defaults.
 */
export function comparePair(
  currentTicker: string | null,
  recent: readonly string[],
  watchlist: readonly string[],
): ComparePair {
  const candidates = [
    ...(currentTicker ? [currentTicker] : []),
    ...recent,
    ...watchlist,
    ...POPULAR_TICKERS,
  ];
  const a = candidates[0];
  const b = candidates.find((t) => t !== a) ?? a;
  return { a, b };
}

export function compareHref({ a, b }: ComparePair): string {
  const params = new URLSearchParams({ a, b });
  return `${ROUTES.compare}?${params.toString()}`;
}

/** The pair already on screen at /compare?a=X&b=Y, if both are set. */
export function pairFromSearch(search: string): ComparePair | null {
  const params = new URLSearchParams(search);
  const a = params.get("a")?.trim().toUpperCase();
  const b = params.get("b")?.trim().toUpperCase();
  return a && b ? { a, b } : null;
}

/**
 * Whether a watchlist row's link is the page on screen. A row opens its
 * ticker's options page, so on that ticker's research dashboard the row
 * is highlighted as the ticker in view, but isn't the current page.
 */
export function rowIsCurrentPage(ticker: string, currentTicker: string | null, pathname: string): boolean {
  return ticker === currentTicker && pathname.startsWith("/options/");
}

/**
 * The ticker Options opens: the one on screen, else the last one opened
 * (on its options page or its research dashboard), else SPY.
 */
export function optionsTicker(currentTicker: string | null, recent: readonly string[]): string {
  return currentTicker ?? recent[0] ?? DEFAULT_OPTIONS_TICKER;
}

export function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) window.localStorage.setItem(COLLAPSED_KEY, "1");
    else window.localStorage.removeItem(COLLAPSED_KEY);
  } catch {
    // Private mode — the preference just doesn't persist.
  }
}

/** "⌘K" on Apple platforms, "Ctrl K" elsewhere — matches AppShell's listener. */
export function searchShortcutLabel(
  userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): string {
  return /Mac|iPhone|iPad/.test(userAgent) ? "⌘K" : "Ctrl K";
}
