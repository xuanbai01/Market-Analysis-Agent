/**
 * PhoneNav — the app's navigation below md (768 px), where the sidebar is
 * hidden: a bar fixed to the bottom with the places one goes most, and a
 * More sheet with the rest (the pages not in the bar, grouped as Trade and
 * Research like the sidebar, the watchlist, sign out). Until 2026-12-22 a
 * 64 px icon rail took about 15% of a phone's width on every page.
 *
 * The bar follows the trading loop (ADR 0010, amended 2026-12-22): Today,
 * Options, Search, then Positions when an owner key is stored (Compare
 * otherwise), and More. Watchlist rows open the options page; recent
 * tickers are in search.
 *
 * Presentational, like SidebarShell: AppShell passes plain values in.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { rowIsCurrentPage, type ComparePair } from "../lib/sidebar";
import { ROUTES } from "../lib/routes";
import {
  IconClose,
  IconCompare,
  IconHome,
  IconLens,
  IconMore,
  IconOptions,
  IconPositions,
  IconResearch,
  IconSearch,
  IconSignOut,
  IconTrades,
  IconWalls,
} from "./icons";

export interface PhoneNavProps {
  pathname: string;
  /** Ticker of the symbol or options page on screen, else null. */
  currentTicker: string | null;
  compare: ComparePair;
  compareHref: string;
  /** Where Options goes (`optionsTicker` in lib/sidebar). */
  optionsHref: string;
  watchlist: readonly string[];
  onSearch: () => void;
  onSignOut: () => void;
  onUnwatch: (ticker: string) => void;
  /** An owner key is stored: Positions takes a place in the bar. */
  owner?: boolean;
}

const SHEET_ID = "phone-more";

const FOCUS = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-strata-highlight";

function tabClass(active: boolean): string {
  return `flex h-14 w-full flex-col items-center justify-center gap-1 text-xs ${active ? "text-strata-hi" : "text-strata-dim"} ${FOCUS}`;
}

export function PhoneNav(props: PhoneNavProps) {
  const { pathname, currentTicker, compare, compareHref, optionsHref, watchlist, onSearch, onSignOut, onUnwatch, owner = false } = props;
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const compareName = `Compare ${compare.a} vs ${compare.b}`;
  const onCompare = pathname.startsWith(ROUTES.compare);
  const onLenses = pathname.startsWith(ROUTES.lenses);

  const close = useCallback(() => {
    setOpen(false);
    moreRef.current?.focus();
  }, []);

  return (
    <>
      <nav
        aria-label="Main"
        data-testid="phone-nav"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-strata-line bg-strata-canvas pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-cols-5">
          <li>
            <Tab to={ROUTES.landing} label="Today" icon={<IconHome />} active={pathname === ROUTES.landing} />
          </li>
          <li>
            <Tab to={optionsHref} label="Options" icon={<IconOptions />} active={pathname.startsWith("/options/")} />
          </li>
          <li>
            <button type="button" onClick={onSearch} aria-label="Search tickers" className={tabClass(false)}>
              <IconSearch />
              <span>Search</span>
            </button>
          </li>
          <li>
            {owner ? (
              <Tab to={ROUTES.positions} label="Positions" icon={<IconPositions />} active={pathname.startsWith(ROUTES.positions)} />
            ) : (
              <Tab to={compareHref} label="Compare" ariaLabel={compareName} icon={<IconCompare />} active={onCompare} />
            )}
          </li>
          <li>
            <button
              ref={moreRef}
              type="button"
              onClick={() => setOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? SHEET_ID : undefined}
              className={tabClass(open)}
            >
              <IconMore />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>
      {open && (
        <MoreSheet onClose={close}>
          <nav aria-label="Trade" className="mb-4 flex flex-col gap-0.5">
            <h3 className="mb-1 text-label text-strata-muted">Trade</h3>
            <SheetLink to={ROUTES.walls} label="Walls" icon={<IconWalls />} active={pathname.startsWith(ROUTES.walls)} onPick={close} />
            {owner && (
              <SheetLink to={ROUTES.trades} label="Trades" icon={<IconTrades />} active={pathname.startsWith(ROUTES.trades)} onPick={close} />
            )}
          </nav>
          <Watchlist tickers={watchlist} currentTicker={currentTicker} pathname={pathname} onPick={close} onRemove={onUnwatch} />
          <nav aria-label="Research" className="mb-4 flex flex-col gap-0.5">
            <h3 className="mb-1 text-label text-strata-muted">Research</h3>
            <SheetLink to={ROUTES.research} label="Companies" icon={<IconResearch />} active={pathname.startsWith(ROUTES.research)} onPick={close} />
            {owner && (
              <SheetLink to={compareHref} label="Compare" ariaLabel={compareName} icon={<IconCompare />} active={onCompare} onPick={close} />
            )}
            <SheetLink to={ROUTES.lenses} label="Lenses" icon={<IconLens />} active={onLenses} onPick={close} />
          </nav>
          <button
            type="button"
            onClick={onSignOut}
            className={`mt-4 flex h-11 w-full items-center gap-3 rounded-md px-3 text-sm text-strata-dim hover:bg-strata-raise hover:text-strata-fg ${FOCUS}`}
          >
            <IconSignOut />
            Sign out
          </button>
        </MoreSheet>
      )}
    </>
  );
}

function Tab({ to, label, ariaLabel, icon, active }: { to: string; label: string; ariaLabel?: string; icon: ReactNode; active: boolean }) {
  return (
    <Link to={to} aria-label={ariaLabel ?? label} aria-current={active ? "page" : undefined} className={tabClass(active)}>
      <span className={active ? "text-strata-highlight" : undefined}>{icon}</span>
      <span>{label}</span>
    </Link>
  );
}

/** A sheet from the bottom: Escape, the close button or the backdrop
 *  closes it, focus starts on the close button and goes back to More.
 *  It's modal, so Tab and Shift+Tab go round its own controls, and focus
 *  that got behind it is brought back in. */
function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !sheetRef.current) return;
      const stops = Array.from(sheetRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
      if (stops.length === 0) return;
      const [first, last] = [stops[0], stops[stops.length - 1]];
      const inside = sheetRef.current.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 md:hidden">
      <div data-testid="phone-more-backdrop" aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={sheetRef}
        id={SHEET_ID}
        role="dialog"
        aria-modal="true"
        aria-label="More"
        className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-xl border-t border-strata-border bg-strata-surface px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-label text-strata-muted">More</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={`flex h-9 w-9 items-center justify-center rounded-md text-strata-dim hover:bg-strata-raise hover:text-strata-fg ${FOCUS}`}
          >
            <IconClose />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SheetLink({
  to,
  label,
  ariaLabel,
  icon,
  active,
  onPick,
}: {
  to: string;
  label: string;
  ariaLabel?: string;
  icon: ReactNode;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <Link
      to={to}
      aria-label={ariaLabel ?? label}
      aria-current={active ? "page" : undefined}
      onClick={onPick}
      className={`flex h-11 items-center gap-3 rounded-md px-3 text-sm ${active ? "bg-strata-raise text-strata-hi" : "text-strata-dim hover:bg-strata-raise hover:text-strata-fg"} ${FOCUS}`}
    >
      {icon}
      <span className="flex-1">{label}</span>
    </Link>
  );
}

/** The watchlist: each ticker opens its options page, with its research
 *  dashboard and a remove button beside it. */
function Watchlist({
  tickers,
  currentTicker,
  pathname,
  onPick,
  onRemove,
}: {
  tickers: readonly string[];
  currentTicker: string | null;
  pathname: string;
  onPick: () => void;
  onRemove: (ticker: string) => void;
}) {
  const action = `flex h-9 w-8 items-center justify-center rounded-md text-strata-muted hover:bg-strata-raise hover:text-strata-fg ${FOCUS}`;
  return (
    <section aria-label="Watchlist" className="mb-4">
      <h3 className="mb-1.5 text-label text-strata-muted">Watchlist</h3>
      {tickers.length === 0 ? (
        <p className="text-caption text-strata-muted">{"Star a ticker's page to pin it here."}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {tickers.map((ticker) => {
            const active = ticker === currentTicker;
            return (
              <li key={ticker} className={`flex items-center rounded-md border ${active ? "border-strata-highlight" : "border-strata-border"}`}>
                <Link
                  to={ROUTES.options(ticker)}
                  aria-label={ticker}
                  aria-current={rowIsCurrentPage(ticker, currentTicker, pathname) ? "page" : undefined}
                  data-on-screen={active || undefined}
                  onClick={onPick}
                  className={`flex h-9 items-center rounded-md px-3 font-mono text-sm ${active ? "text-strata-hi" : "text-strata-fg hover:bg-strata-raise"} ${FOCUS}`}
                >
                  {ticker}
                </Link>
                <Link to={ROUTES.symbol(ticker)} aria-label={`${ticker} research dashboard`} onClick={onPick} className={action}>
                  <IconResearch />
                </Link>
                <button type="button" onClick={() => onRemove(ticker)} aria-label={`Remove ${ticker} from watchlist`} className={action}>
                  <IconClose />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
