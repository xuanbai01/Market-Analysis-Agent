/**
 * SidebarShell — the left sidebar on every signed-in page.
 *
 * Regrouped 2026-12-22 around the trading loop (ADR 0010, amended), top
 * to bottom:
 *
 *   Search     opens the ⌘K modal, which also lists recent tickers
 *   Trade      Today, Options (the ticker on screen, else the last one
 *              opened, else SPY), Walls, and with an owner key Positions,
 *              Trades
 *   Watchlist  starred tickers; a row opens its options page, and its
 *              hover actions open the research dashboard or unstar it
 *   Research   Companies (the research search), Compare, Lenses:
 *              quieter, at the bottom
 *
 * plus Collapse and Sign out in the footer. Until 2026-12-22 every ticker
 * row opened the research dashboard, Options had no entry, and Recent
 * had a section of its own.
 *
 * Rules:
 *   - Navigation is a link (real href: middle-click, copy link work);
 *     an action (search, remove, sign out, collapse) is a button.
 *   - Active state comes from the URL: Today on "/", Options on
 *     "/options/…", Compare on "/compare", a ticker row when its ticker
 *     is on screen (its options page or its dashboard).
 *   - Expanded (224 px) on md+ screens unless the user collapsed it to
 *     the 64 px rail. The rail keeps every item — icons get tooltips,
 *     ticker rows stay as compact symbols, group names go.
 *   - Hidden below md, where PhoneNav's bottom bar takes over.
 *
 * Presentational: AppShell owns the URL, storage and modal wiring and
 * passes plain values in, so this component renders the same in tests.
 */
import type { ReactNode } from "react";
import { Link } from "react-router";

import { rowIsCurrentPage, type ComparePair } from "../lib/sidebar";
import { ROUTES } from "../lib/routes";
import {
  BrandMark,
  IconClose,
  IconCollapse,
  IconCompare,
  IconExpand,
  IconHome,
  IconLens,
  IconOptions,
  IconPositions,
  IconResearch,
  IconSearch,
  IconSignOut,
  IconStar,
  IconTrades,
  IconWalls,
} from "./icons";

export interface SidebarShellProps {
  /** User chose the rail. Below md the rail shows regardless. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  pathname: string;
  /** Ticker of the options page or dashboard on screen, else null. */
  currentTicker: string | null;
  compare: ComparePair;
  compareHref: string;
  /** Where Options goes (`optionsTicker` in lib/sidebar). */
  optionsHref: string;
  watchlist: readonly string[];
  searchShortcut: string;
  onSearch: () => void;
  onUnwatch: (ticker: string) => void;
  onSignOut: () => void;
  /** An owner key is stored: link the owner's pages. */
  owner?: boolean;
}

export function SidebarShell(props: SidebarShellProps) {
  const {
    collapsed,
    onToggleCollapsed,
    pathname,
    currentTicker,
    compare,
    compareHref,
    optionsHref,
    watchlist,
    searchShortcut,
    onSearch,
    onUnwatch,
    onSignOut,
    owner = false,
  } = props;
  const layout = layoutClasses(collapsed);

  return (
    <aside
      id="app-sidebar"
      data-sidebar="strata"
      data-collapsed={collapsed ? "true" : "false"}
      className={[
        "sticky top-0 hidden h-screen flex-shrink-0 flex-col border-r border-strata-line bg-strata-canvas transition-[width] duration-150 md:flex",
        layout.width,
      ].join(" ")}
    >
      <div className="px-2 pb-3 pt-5">
        <Link
          to={ROUTES.landing}
          aria-label="Market Analysis Agent home"
          title={collapsed ? "Market Analysis Agent" : undefined}
          className={`flex h-9 items-center gap-2.5 rounded-md px-1.5 ${layout.align} focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight`}
        >
          <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-strata-highlight text-strata-canvas">
            <BrandMark />
          </span>
          {layout.label && (
            <span className={`${layout.label} truncate text-sm font-semibold tracking-tight text-strata-hi`}>
              Market Agent
            </span>
          )}
        </Link>
      </div>

      <nav aria-label="Main" className="flex flex-col gap-0.5 px-2">
        <button
          type="button"
          onClick={onSearch}
          aria-label="Search tickers"
          aria-keyshortcuts={searchShortcut === "⌘K" ? "Meta+K" : "Control+K"}
          title={collapsed ? `Search (${searchShortcut})` : undefined}
          className={itemClass(false, layout.align)}
        >
          <IconSearch />
          {layout.label && (
            <>
              <span className={`${layout.label} flex-1 text-left`}>Search</span>
              <kbd className={`${layout.label} rounded border border-strata-border px-1.5 font-mono text-xs leading-4 text-strata-muted`}>
                {searchShortcut}
              </kbd>
            </>
          )}
        </button>
        <GroupLabel title="Trade" collapsed={collapsed} />
        <NavItem
          to={ROUTES.landing}
          label="Today"
          icon={<IconHome />}
          active={pathname === ROUTES.landing}
          collapsed={collapsed}
        />
        <NavItem
          to={optionsHref}
          label="Options"
          icon={<IconOptions />}
          active={pathname.startsWith("/options/")}
          collapsed={collapsed}
        />
        <NavItem
          to={ROUTES.walls}
          label="Walls"
          icon={<IconWalls />}
          active={pathname.startsWith(ROUTES.walls)}
          collapsed={collapsed}
        />
        {owner && (
          <NavItem
            to={ROUTES.positions}
            label="Positions"
            icon={<IconPositions />}
            active={pathname.startsWith(ROUTES.positions)}
            collapsed={collapsed}
          />
        )}
        {owner && (
          <NavItem
            to={ROUTES.trades}
            label="Trades"
            icon={<IconTrades />}
            active={pathname.startsWith(ROUTES.trades)}
            collapsed={collapsed}
          />
        )}
      </nav>

      <div className="mt-5 flex flex-1 flex-col overflow-y-auto px-2 pb-4">
        <Watchlist
          tickers={watchlist}
          currentTicker={currentTicker}
          pathname={pathname}
          collapsed={collapsed}
          onUnwatch={onUnwatch}
        />
      </div>

      <nav aria-label="Research" className="flex flex-col gap-0.5 px-2 pb-3">
        <GroupLabel title="Research" collapsed={collapsed} />
        <NavItem
          to={ROUTES.research}
          label="Companies"
          icon={<IconResearch />}
          active={pathname.startsWith(ROUTES.research)}
          collapsed={collapsed}
        />
        <NavItem
          to={compareHref}
          label="Compare"
          ariaLabel={`Compare ${compare.a} vs ${compare.b}`}
          icon={<IconCompare />}
          active={pathname.startsWith(ROUTES.compare)}
          collapsed={collapsed}
        />
        <NavItem
          to={ROUTES.lenses}
          label="Lenses"
          icon={<IconLens />}
          active={pathname.startsWith(ROUTES.lenses)}
          collapsed={collapsed}
        />
      </nav>

      <div className="flex flex-col gap-0.5 border-t border-strata-line px-2 py-3">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-controls="app-sidebar"
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : undefined}
          // Below md the sidebar is hidden (PhoneNav takes over), so no toggle there.
          className={`${itemClass(false, layout.align)} hidden md:flex`}
        >
          {collapsed ? <IconExpand /> : <IconCollapse />}
          {layout.label && <span className={layout.label}>Collapse</span>}
        </button>
        <button
          type="button"
          onClick={onSignOut}
          aria-label="Sign out"
          title={collapsed ? "Sign out" : undefined}
          className={itemClass(false, layout.align)}
        >
          <IconSignOut />
          {layout.label && <span className={layout.label}>Sign out</span>}
        </button>
      </div>
    </aside>
  );
}

interface Layout {
  width: string;
  align: string;
  /** Class for text that shows only when expanded; null = don't render. */
  label: string | null;
  /** Same, for a label that lays out its own children in a row. */
  labelRow: string | null;
}

/**
 * Collapsed → the rail. Expanded → full width from md up; labels exist in
 * the DOM but show from md up. Below md the sidebar is hidden and PhoneNav
 * shows instead, so the narrow classes there never draw.
 */
function layoutClasses(collapsed: boolean): Layout {
  if (collapsed) {
    return { width: "w-16", align: "justify-center", label: null, labelRow: null };
  }
  return {
    width: "w-16 md:w-56",
    align: "justify-center md:justify-start",
    label: "hidden md:inline",
    labelRow: "hidden md:flex",
  };
}

function itemClass(active: boolean, align: string): string {
  return [
    "flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-sm transition-colors",
    "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight",
    align,
    active
      ? "bg-strata-raise text-strata-hi"
      : "text-strata-dim hover:bg-strata-raise hover:text-strata-fg",
  ].join(" ");
}

/** A group's name above its links; the rail draws a rule instead. */
function GroupLabel({ title, collapsed }: { title: string; collapsed: boolean }) {
  if (collapsed) return <div aria-hidden="true" className="mx-2.5 my-2 border-t border-strata-line" />;
  return <h2 className="mt-4 hidden px-2.5 pb-1 text-label text-strata-muted md:block">{title}</h2>;
}

interface NavItemProps {
  to: string;
  label: string;
  ariaLabel?: string;
  icon: ReactNode;
  active: boolean;
  collapsed: boolean;
}

function NavItem({ to, label, ariaLabel, icon, active, collapsed }: NavItemProps) {
  const layout = layoutClasses(collapsed);
  return (
    <Link
      to={to}
      aria-label={ariaLabel ?? label}
      aria-current={active ? "page" : undefined}
      title={collapsed ? (ariaLabel ?? label) : undefined}
      className={itemClass(active, layout.align)}
    >
      <span className={active ? "text-strata-highlight" : undefined}>{icon}</span>
      {layout.label && <span className={layout.label}>{label}</span>}
    </Link>
  );
}

const ROW_ACTION =
  "flex h-6 w-6 items-center justify-center rounded text-strata-muted opacity-0 transition hover:bg-strata-line hover:text-strata-fg focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight group-hover:opacity-100";

interface WatchlistProps {
  tickers: readonly string[];
  currentTicker: string | null;
  pathname: string;
  collapsed: boolean;
  onUnwatch: (ticker: string) => void;
}

function Watchlist({ tickers, currentTicker, pathname, collapsed, onUnwatch }: WatchlistProps) {
  const isEmpty = tickers.length === 0;
  // The rail has no room for an empty-state sentence: hide the section.
  if (isEmpty && collapsed) return null;
  const layout = layoutClasses(collapsed);

  return (
    <section
      aria-label="Watchlist"
      data-section="watchlist"
      className={isEmpty ? "hidden md:block" : undefined}
    >
      <div className={`mb-1 flex h-6 items-center px-2.5 ${layout.align}`}>
        {/* Rail: the icon names the section (tooltip on hover). */}
        <span title="Watchlist" className={`text-strata-muted ${collapsed ? "" : "md:hidden"}`}>
          <IconStar />
        </span>
        {layout.label && <h2 className="hidden flex-1 text-label text-strata-muted md:block">Watchlist</h2>}
      </div>
      {isEmpty ? (
        <p className="px-2.5 text-xs leading-relaxed text-strata-muted">{"Star a ticker's page to pin it here."}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {tickers.map((ticker) => {
            // Highlighted while its ticker is on screen; the current page
            // only on its own options page, which is where it links.
            const active = ticker === currentTicker;
            return (
              <li key={ticker} className="group relative">
                <Link
                  to={ROUTES.options(ticker)}
                  aria-label={ticker}
                  aria-current={rowIsCurrentPage(ticker, currentTicker, pathname) ? "page" : undefined}
                  data-on-screen={active || undefined}
                  title={collapsed ? `${ticker} options` : undefined}
                  className={[
                    "flex h-8 w-full items-center rounded-md px-2.5 font-mono transition-colors",
                    "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight",
                    collapsed ? "justify-center text-xs" : "justify-center text-xs md:justify-start md:text-[13px]",
                    active
                      ? "bg-strata-raise text-strata-hi"
                      : "text-strata-dim hover:bg-strata-raise hover:text-strata-fg",
                  ].join(" ")}
                >
                  <span className="truncate">{ticker}</span>
                </Link>
                {/* Row actions need the expanded width. */}
                {layout.label && (
                  <span className="absolute right-1 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 md:flex">
                    <Link
                      to={ROUTES.symbol(ticker)}
                      aria-label={`${ticker} research dashboard`}
                      title="Research dashboard"
                      className={ROW_ACTION}
                    >
                      <IconResearch />
                    </Link>
                    <button
                      type="button"
                      onClick={() => onUnwatch(ticker)}
                      aria-label={`Remove ${ticker} from watchlist`}
                      title="Remove from watchlist"
                      className={ROW_ACTION}
                    >
                      <IconClose />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
