/**
 * WatchlistScreener — the watchlist as one table on Today (the front-door
 * plan's step 5; ADR 0010's find stage), from tastytrade's market metrics
 * in one call (`/v1/owner/screener`): IV30, tastytrade's IV rank (as a bar)
 * and percentile, IV30 over HV30, the 30-day move IV30 prices, and the next
 * report. Each ticker opens its options page. The owner's alone (ADR 0009):
 * tastytrade's figures stay in memory while the table shows them.
 *
 * Unsorted it keeps the watchlist's order; a column header sorts by that
 * column, again for the other way. Nothing here ranks a ticker or says what
 * to trade.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { clearOwnerKey } from "../../lib/owner";
import { fetchScreener, isOwnerKeyRefused } from "../../lib/owner-api";
import type { ScreenerRow } from "../../lib/owner-schemas";
import { ROUTES } from "../../lib/routes";
import { MAX_SCREENED, type Sort, type SortKey, ivOverHv, reportLabel, screenerSentence, sortRows } from "../../lib/screener";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";
import { useWatchlist } from "../../lib/watchlist";
import { ErrorBanner } from "../ErrorBanner";
import { SentenceText, pct } from "../options/chart-kit";
import { useSignOutOn401 } from "../options/useSignOutOn401";

const A_MINUTE = 60_000; // the server keeps a read as long

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "iv", label: "IV30" },
  { key: "rank", label: "IV rank" },
  { key: "percentile", label: "IV percentile" },
  { key: "over", label: "IV − HV30" },
  { key: "move", label: "30-day move" },
  { key: "report", label: "Next report" },
];

const maybePct = (v: number | null) => (v === null ? "—" : pct(v));

function points(v: number | null): string {
  if (v === null) return "—";
  const rounded = Math.round(v * 1000) / 10; // the sign after rounding: no "−0.0"
  return `${rounded > 0 ? "+" : rounded < 0 ? "\u2212" : ""}${Math.abs(rounded).toFixed(1)} pts`;
}

function RankBar({ rank }: { rank: number | null }) {
  if (rank === null) return <span className="text-strata-dim">—</span>;
  const label = `${Math.round(rank * 100)}%`;
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span role="img" aria-label={`IV rank ${label}`} className="relative inline-block h-1.5 w-14 rounded-full bg-strata-line">
        <span className="absolute inset-y-0 left-0 rounded-full bg-strata-highlight" style={{ width: `${Math.min(100, Math.max(0, rank * 100))}%` }} />
      </span>
      <span aria-hidden="true">{label}</span>
    </span>
  );
}

function Row({ row }: { row: ScreenerRow }) {
  const cell = "whitespace-nowrap px-2 py-1.5 text-right";
  return (
    <tr data-testid="screener-row" data-symbol={row.symbol} className="border-b border-strata-border/40">
      <td className="px-2 py-1.5 text-left">
        <Link to={ROUTES.options(row.symbol)} className="text-strata-hi hover:text-strata-highlight hover:underline">
          {row.symbol}
        </Link>
      </td>
      <td className={cell}>{maybePct(row.metrics.iv30)}</td>
      <td className={cell}>
        <RankBar rank={row.metrics.iv_rank} />
      </td>
      <td className={cell}>{row.metrics.iv_percentile === null ? "—" : `${Math.round(row.metrics.iv_percentile * 100)}%`}</td>
      <td className={cell}>{points(ivOverHv(row))}</td>
      <td className={cell}>{row.expected_move_30d === null ? "—" : `±${pct(row.expected_move_30d)}`}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-left">{reportLabel(row)}</td>
    </tr>
  );
}

export function WatchlistScreener({ ownerKey }: { ownerKey: string }) {
  const watchlist = useWatchlist();
  const asked = watchlist.slice(0, MAX_SCREENED);
  const [sort, setSort] = useState<Sort | null>(null);
  const query = useQuery({
    queryKey: ["owner-screener", asked.join(",")],
    queryFn: () => fetchScreener(ownerKey, asked),
    enabled: asked.length > 0,
    staleTime: A_MINUTE,
    gcTime: 0, // tastytrade's figures leave memory with the table (ADR 0009)
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  const refused = isOwnerKeyRefused(query.error);
  useEffect(() => {
    if (refused) clearOwnerKey(); // the table goes with the key
  }, [refused]);
  if (unauthorized || refused) return null;

  const pick = (key: SortKey) =>
    setSort((now) => (now?.key === key ? { key, desc: !now.desc } : { key, desc: key !== "report" }));
  const screen = query.data;
  return (
    <section data-testid="screener" aria-label="Watchlist screener" className="mt-6 min-w-0 rounded-md border border-strata-border bg-strata-surface p-4">
      <h2 className="text-label text-strata-muted">Watchlist · tastytrade live</h2>
      {watchlist.length === 0 && (
        <p data-testid="screener-empty" className="mt-2 text-sm text-strata-dim">
          Star a ticker on its options page to screen it here.
        </p>
      )}
      {watchlist.length > MAX_SCREENED && (
        <p data-testid="screener-capped" className="mt-1 text-caption text-strata-dim">
          Reading the first {MAX_SCREENED} of the {watchlist.length} starred.
        </p>
      )}
      {asked.length > 0 && query.isPending && <p className="mt-2 font-mono text-sm text-strata-dim">Reading the watchlist from tastytrade…</p>}
      {query.error && (
        <div className="mt-2">
          <ErrorBanner error={query.error} />
        </div>
      )}
      {screen && (
        <>
          {(() => {
            const sentence = screenerSentence(screen);
            return sentence ? (
              <p data-testid="screener-summary" className="mt-2 text-sm leading-relaxed text-strata-fg">
                <SentenceText sentence={sentence} />
              </p>
            ) : null;
          })()}
          <div className={`mt-3 overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("Watchlist screener")}>
            <table className="w-full font-mono text-xs tabular-nums">
              <thead className="text-strata-muted">
                <tr className="border-b border-strata-border">
                  <th className="px-2 py-1 text-left">Ticker</th>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      aria-sort={sort?.key === c.key ? (sort.desc ? "descending" : "ascending") : "none"}
                      className={`px-2 py-1 ${c.key === "report" ? "text-left" : "text-right"}`}
                    >
                      <button type="button" onClick={() => pick(c.key)} className="whitespace-nowrap hover:text-strata-hi">
                        {c.label}
                        {sort?.key === c.key && <span aria-hidden="true">{sort.desc ? " ▾" : " ▴"}</span>}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortRows(screen.rows, sort).map((row) => (
                  <Row key={row.symbol} row={row} />
                ))}
              </tbody>
            </table>
          </div>
          {screen.missing.length > 0 && (
            <p data-testid="screener-missing" className="mt-2 text-caption text-strata-dim">
              tastytrade sent nothing for {screen.missing.join(", ")}.
            </p>
          )}
          <p data-testid="screener-note" className="mt-2 text-caption text-strata-muted">
            tastytrade&rsquo;s IV rank and percentile, over its past year; HV30 is the last 30 days&rsquo; realized volatility. The 30-day move is one standard deviation, from IV30.
            IV30 here is tastytrade&rsquo;s own measure, a few points above the options page&rsquo;s at-the-money IV30.
          </p>
        </>
      )}
    </section>
  );
}
