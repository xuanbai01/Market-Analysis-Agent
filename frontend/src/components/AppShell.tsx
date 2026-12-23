/**
 * AppShell — the persistent chrome for all signed-in routes: sidebar
 * on the left, the page (via Outlet) on the right, and the ⌘K search
 * modal on top.
 *
 * This is where the sidebar's inputs come from:
 *   - the URL       → active item, the ticker on screen, the Compare pair
 *   - localStorage  → watchlist + recent (live via useWatchlist /
 *                     useRecent), the collapsed preference; recent picks
 *                     what Options and Compare open
 *   - its handlers  → open search (a pick opens the options page or the
 *                     research dashboard), unstar, sign out
 *
 * The search modal is lazy-loaded so the main bundle pays only the
 * dynamic-import shim.
 */
import { Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Outlet, useLocation, useMatch, useNavigate } from "react-router";

import { clearStoredToken } from "../lib/auth";
import { clearOwnerKey, useOwnerKey } from "../lib/owner";
import { useRecent } from "../lib/recent";
import { ROUTE_PATHS, ROUTES } from "../lib/routes";
import {
  comparePair,
  compareHref,
  optionsTicker,
  pairFromSearch,
  readSidebarCollapsed,
  searchShortcutLabel,
  writeSidebarCollapsed,
} from "../lib/sidebar";
import { lazyWithReload } from "../lib/lazy-with-reload";
import { removeFromWatchlist, useWatchlist } from "../lib/watchlist";
import { ErrorBoundary } from "./ErrorBoundary";
import { MarketStrip } from "./MarketStrip";
import { PhoneNav } from "./PhoneNav";
import { SidebarShell } from "./SidebarShell";
import type { SearchTarget } from "./search/SearchModal";

const SearchModal = lazyWithReload(() => import("./search/SearchModal"));

/** Match Cmd+K on Mac, Ctrl+K elsewhere. */
function isOpenSearchShortcut(e: KeyboardEvent): boolean {
  if (e.key !== "k" && e.key !== "K") return false;
  return e.metaKey || e.ctrlKey;
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const symbolMatch = useMatch(ROUTE_PATHS.symbol);
  const optionsMatch = useMatch(ROUTE_PATHS.options);
  const currentTicker = (symbolMatch ?? optionsMatch)?.params.ticker?.toUpperCase() ?? null;

  const watchlist = useWatchlist();
  const recent = useRecent();

  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [searchOpen, setSearchOpen] = useState(false);
  const ownerKey = useOwnerKey();

  // Global ⌘K / Ctrl+K listener.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isOpenSearchShortcut(e)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // On /compare the link keeps the pair on screen; elsewhere it offers
  // the ticker in view against the user's next one.
  const pairOnScreen = location.pathname.startsWith(ROUTES.compare)
    ? pairFromSearch(location.search)
    : null;
  const pair = pairOnScreen ?? comparePair(currentTicker, recent, watchlist);
  const optionsHref = ROUTES.options(optionsTicker(currentTicker, recent));

  function handleToggleCollapsed() {
    setCollapsed((prev) => {
      writeSidebarCollapsed(!prev);
      return !prev;
    });
  }

  function handleSearchSelect(ticker: string, target: SearchTarget) {
    setSearchOpen(false);
    navigate(target === "options" ? ROUTES.options(ticker) : ROUTES.symbol(ticker));
  }

  function handleSignOut() {
    clearStoredToken();
    clearOwnerKey();
    queryClient.clear();
    navigate(ROUTES.login, { replace: true });
  }

  return (
    <div className="flex min-h-full bg-strata-canvas text-strata-fg">
      <SidebarShell
        collapsed={collapsed}
        onToggleCollapsed={handleToggleCollapsed}
        pathname={location.pathname}
        currentTicker={currentTicker}
        compare={pair}
        compareHref={compareHref(pair)}
        optionsHref={optionsHref}
        watchlist={watchlist}
        searchShortcut={searchShortcutLabel()}
        onSearch={() => setSearchOpen(true)}
        onUnwatch={removeFromWatchlist}
        onSignOut={handleSignOut}
        owner={ownerKey !== null}
      />
      {/* Below md the sidebar is hidden and this bar takes its place. */}
      <PhoneNav
        pathname={location.pathname}
        currentTicker={currentTicker}
        compare={pair}
        compareHref={compareHref(pair)}
        optionsHref={optionsHref}
        watchlist={watchlist}
        onSearch={() => setSearchOpen(true)}
        onSignOut={handleSignOut}
        onUnwatch={removeFromWatchlist}
        owner={ownerKey !== null}
      />
      {/* pb-16 below md: room for the phone bar, so it never covers a page's end. */}
      <main className="min-w-0 flex-1 pb-16 md:pb-0">
        {/* A crash in the strip or the page stays there: the sidebar
            keeps working, and moving to another route retries. */}
        <ErrorBoundary label="Market strip" variant="silent">
          <MarketStrip />
        </ErrorBoundary>
        <ErrorBoundary label="This page" variant="page" resetKey={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
      {searchOpen && (
        <Suspense fallback={null}>
          <SearchModal
            isOpen={searchOpen}
            onClose={() => setSearchOpen(false)}
            onSelect={handleSearchSelect}
          />
        </Suspense>
      )}
    </div>
  );
}
