/**
 * SearchModal — Phase 4.7. Triggered by ⌘K (or Ctrl+K) from anywhere
 * in the app.
 *
 * Filterable input over the union of:
 *   - recent tickers (front)
 *   - watchlist tickers (middle)
 *   - POPULAR_TICKERS curated list (back, deduped against the others)
 *
 * Enter, or a row → onSelect(ticker, "options"): the options page, since
 * 2026-12-22 (ADR 0010, amended). Shift+Enter, or a row's Research
 * button → onSelect(ticker, "research"): the research dashboard. The
 * caller navigates; this component is router-agnostic so it tests
 * cleanly without MemoryRouter.
 *
 * Recent tickers are listed first, and cleared from here (the sidebar's
 * Recent section went on 2026-12-22). Esc closes via onClose.
 *
 * Lazy-loaded by App.tsx so the modal's tree (~3-4 KB gz) only ships
 * on first ⌘K, not in the main bundle.
 */
import { useEffect, useMemo, useRef, useState } from "react";

import { clearRecent, listRecent } from "../../lib/recent";
import { listWatchlist } from "../../lib/watchlist";
import { POPULAR_TICKERS } from "../../lib/popular-tickers";

/** Where a picked ticker opens. */
export type SearchTarget = "options" | "research";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (ticker: string, target: SearchTarget) => void;
}

interface Suggestion {
  ticker: string;
  source: "recent" | "watchlist" | "popular";
}

function buildSuggestions(recent: readonly string[]): Suggestion[] {
  const watchlist = listWatchlist();

  const seen = new Set<string>();
  const out: Suggestion[] = [];

  for (const t of recent) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ ticker: t, source: "recent" });
  }
  for (const t of watchlist) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ ticker: t, source: "watchlist" });
  }
  for (const t of POPULAR_TICKERS) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ ticker: t, source: "popular" });
  }
  return out;
}

function filterSuggestions(all: Suggestion[], query: string): Suggestion[] {
  const q = query.trim().toUpperCase();
  if (!q) return all;
  return all.filter((s) => s.ticker.includes(q));
}

function sourceLabel(source: Suggestion["source"]): string {
  if (source === "recent") return "Recent";
  if (source === "watchlist") return "Watchlist";
  return "Popular";
}

export function SearchModal({ isOpen, onClose, onSelect }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  // AppShell mounts the modal afresh on each open, so this starts false.
  const [cleared, setCleared] = useState(false);

  // Build the suggestion union when the modal opens, and again once
  // recent tickers are cleared from it.
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!isOpen) return [];
    return buildSuggestions(cleared ? [] : listRecent());
  }, [isOpen, cleared]);

  // Reset query + autofocus on open.
  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    // Focus on the next tick so the input is mounted.
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [isOpen]);

  if (!isOpen) return null;

  const filtered = filterSuggestions(suggestions, query);
  const hasRecent = suggestions.some((s) => s.source === "recent");

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const trimmed = query.trim().toUpperCase();
      if (!trimmed) return;
      onSelect(trimmed, event.shiftKey ? "research" : "options");
      return;
    }
  }

  function handleClearRecent() {
    clearRecent();
    setCleared(true);
    inputRef.current?.focus();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ticker search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-strata-canvas/80 px-4 pt-24"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-strata-border bg-strata-surface shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-strata-line px-5 py-4">
          <span className="font-mono text-strata-highlight">⌕</span>
          <input
            ref={inputRef}
            type="text"
            placeholder="Search by ticker (e.g. AAPL)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Ticker search input"
            className="flex-1 bg-transparent font-mono text-sm uppercase tracking-wide text-strata-hi placeholder-strata-muted focus:outline-none"
          />
          <kbd className="rounded border border-strata-border px-1.5 py-0.5 font-mono text-xs text-strata-muted">
            Esc
          </kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto py-2">
          {filtered.length === 0 && (
            <li className="px-5 py-2 text-xs text-strata-dim">
              No matches. Press Enter to load &quot;{query.trim().toUpperCase() || "—"}&quot; anyway.
            </li>
          )}
          {filtered.map((s) => (
            <li key={`${s.source}:${s.ticker}`} className="flex items-center pr-3 transition hover:bg-strata-raise">
              <button
                type="button"
                onClick={() => onSelect(s.ticker, "options")}
                aria-label={`${s.ticker} options`}
                className="flex flex-1 items-center justify-between gap-3 px-5 py-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-strata-highlight"
              >
                <span className="font-mono text-sm text-strata-hi">{s.ticker}</span>
                <span className="text-label text-strata-muted">
                  {sourceLabel(s.source)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onSelect(s.ticker, "research")}
                aria-label={`${s.ticker} research dashboard`}
                className="rounded px-2 py-1 text-label text-strata-dim hover:text-strata-hi focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight"
              >
                Research
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-strata-line px-5 py-2.5 text-caption text-strata-muted">
          <span>Enter opens options · Shift+Enter the research dashboard</span>
          {hasRecent && (
            <button
              type="button"
              onClick={handleClearRecent}
              aria-label="Clear recent tickers"
              className="rounded px-1 text-strata-muted hover:text-strata-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight"
            >
              Clear recent
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default SearchModal;
