/**
 * TodayPage — / (the front-door plan's step 3; ADR 0010's find stage).
 * What the index ETFs' options say before a ticker is chosen: a card each
 * for SPY, QQQ and IWM (the price and its change on the day, 30-day IV
 * against what the ETF moved, where IV sits in its own history, and the
 * expected move to the options page's headline expiry), each opening its
 * options page. With the owner key, a line sums the owner's positions, and
 * the watchlist is screened under the cards from tastytrade's market
 * metrics (WatchlistScreener).
 *
 * Each card is the options report read untracked, under the positions
 * page's keys, so a look here isn't recorded as a view of the options
 * page and a later visit there still is. A cold read spends one of the
 * hour's options lookups: three at most a visit, then cached 15 minutes
 * on the server.
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { ApiError } from "../../lib/api";
import { fetchOptionsReport } from "../../lib/options-api";
import type { OptionsReport } from "../../lib/options-schemas";
import { headlineExpiry, ivPercentileTile } from "../../lib/options-text";
import { clearOwnerKey, useOwnerKey } from "../../lib/owner";
import { fetchOwnerPositions, isOwnerKeyRefused } from "../../lib/owner-api";
import { asSentence, portfolioTotals } from "../../lib/positions-glance";
import { signedUsd, usd } from "../../lib/positions-text";
import { ROUTES } from "../../lib/routes";
import { INDEX_CARDS, dayChange, ivGapSentence } from "../../lib/today-text";
import { ErrorBanner } from "../ErrorBanner";
import { SentenceText, money, pct, shortDate } from "../options/chart-kit";
import { useSignOutOn401 } from "../options/useSignOutOn401";
import { WatchlistScreener } from "./WatchlistScreener";

const FIVE_MINUTES = 5 * 60_000;
const FIFTEEN_SECONDS = 15_000;
/** The positions page's key for an untracked read: the two pages share one copy. */
const UNTRACKED = "untracked";

const CHANGE_CLASS = { up: "text-strata-pos", down: "text-strata-neg", flat: "text-strata-dim" } as const;

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded border border-strata-line p-2.5">
      <p className="text-label text-strata-muted">{label}</p>
      <p className="mt-1 font-mono text-lg leading-tight text-strata-hi">{value}</p>
      {sub && <p className="mt-0.5 text-caption text-strata-dim">{sub}</p>}
    </div>
  );
}

/** IV and realized as two bars on one scale: which is larger at a glance. */
function IvBars({ iv, rv }: { iv: number; rv: number }) {
  const scale = Math.max(iv, rv) || 1;
  const bar = (label: string, value: number, color: string) => (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_3.5rem] items-center gap-2">
      <span className="text-caption text-strata-dim">{label}</span>
      <div className="h-2 rounded-full bg-strata-line">
        <div className={`h-2 rounded-full ${color}`} style={{ width: `${(value / scale) * 100}%` }} />
      </div>
      <span className="text-right font-mono text-xs text-strata-fg">{pct(value)}</span>
    </div>
  );
  return (
    <div data-testid="today-iv-bars" role="img" aria-label={`Implied vol ${pct(iv)} against realized ${pct(rv)}`} className="mt-3 space-y-1.5">
      {bar("Implied", iv, "bg-strata-highlight")}
      {bar("Realized", rv, "bg-strata-muted")}
    </div>
  );
}

function CardBody({ report }: { report: OptionsReport }) {
  if (report.status !== "ok") {
    return (
      <p data-testid="today-unusable" className="mt-3 text-sm text-strata-dim">
        {report.status === "no_options"
          ? `${report.symbol} lists no options.`
          : `No usable option quotes for ${report.symbol} right now: Yahoo's are often one-sided outside a session.`}
      </p>
    );
  }
  const change = dayChange(report);
  const expiry = headlineExpiry(report);
  const percentile = ivPercentileTile(report.history);
  const sentence = ivGapSentence(report);
  return (
    <>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span data-testid="today-price" className="font-mono text-2xl text-strata-hi">
          {report.spot !== null ? money(report.spot) : "—"}
        </span>
        <span data-testid="today-change" className={`font-mono text-sm ${change ? CHANGE_CLASS[change.direction] : "text-strata-dim"}`}>
          {change ? `${change.text} ${change.when}` : "no previous close to compare"}
        </span>
      </div>
      <p className="text-caption text-strata-muted">{report.at_close ? "Last close" : "About 15 minutes delayed"}</p>
      <div data-testid="today-tiles" className="mt-3 grid grid-cols-3 gap-2">
        <Tile
          label="Implied vol, 30 days"
          value={report.iv30 !== null ? pct(report.iv30) : "—"}
          sub={report.rv20 !== null ? `vs ${pct(report.rv20)} realized` : undefined}
        />
        <Tile label="IV vs its past" value={percentile.value} sub={percentile.sub} />
        <Tile
          label="Expected move"
          value={expiry ? `±${pct(expiry.expected_move)}` : "—"}
          sub={expiry ? `by ${shortDate(expiry.expiry)}` : undefined}
        />
      </div>
      {report.iv30 !== null && report.rv20 !== null && <IvBars iv={report.iv30} rv={report.rv20} />}
      {sentence && (
        <p data-testid="today-summary" className="mt-3 text-sm leading-relaxed text-strata-fg">
          <SentenceText sentence={sentence} />
        </p>
      )}
    </>
  );
}

function IndexCard({ symbol, tracks }: { symbol: string; tracks: string }) {
  const query = useQuery({
    queryKey: ["options", symbol, UNTRACKED],
    queryFn: () => fetchOptionsReport(symbol, { track: false }), // a look at the home page isn't a view
    staleTime: FIVE_MINUTES,
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  return (
    <section aria-label={`${symbol} options`} data-testid="today-card" className="min-w-0 rounded-md border border-strata-border bg-strata-surface p-4">
      <header className="flex items-baseline justify-between gap-2">
        <Link to={ROUTES.options(symbol)} className="font-mono text-lg text-strata-hi hover:text-strata-highlight hover:underline">
          {symbol}
        </Link>
        <span className="text-caption text-strata-dim">{tracks}</span>
      </header>
      {query.isPending && <p className="mt-3 font-mono text-sm text-strata-dim">Reading {symbol}&rsquo;s options…</p>}
      {query.error && !unauthorized && (
        <div className="mt-3">
          <ErrorBanner error={query.error} />
        </div>
      )}
      {query.data && <CardBody report={query.data} />}
    </section>
  );
}

function PositionsLine({ ownerKey }: { ownerKey: string }) {
  const query = useQuery({
    queryKey: ["owner-positions"],
    queryFn: () => fetchOwnerPositions(ownerKey),
    staleTime: FIFTEEN_SECONDS,
    // tastytrade's figures stay in memory only while something shows them (ADR 0009).
    gcTime: 0,
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  const refused = isOwnerKeyRefused(query.error);
  useEffect(() => {
    if (refused) clearOwnerKey(); // the line goes with the key
  }, [refused]);
  if (refused || unauthorized) return null;
  const positions = query.data;
  const totals = positions ? portfolioTotals(positions.groups) : null;
  const pnl = totals?.pnl.value ?? null;
  // A holding with no live figure is left out of a total, as on the positions page: say which.
  const without = totals ? [...new Set([...totals.value.without, ...totals.pnl.without])] : [];
  return (
    <section
      data-testid="today-positions"
      aria-label="Your positions"
      className="mb-6 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md border border-strata-border bg-strata-surface px-4 py-3"
    >
      <Link to={ROUTES.positions} className="text-sm font-medium text-strata-hi hover:text-strata-highlight hover:underline">
        Your positions
      </Link>
      {query.isPending && <span className="text-caption text-strata-dim">Reading them from tastytrade…</span>}
      {query.error && (
        <span className="text-caption text-strata-neg">
          Your positions couldn&rsquo;t be read: {asSentence(query.error instanceof ApiError ? query.error.title : "")}
        </span>
      )}
      {positions && positions.groups.length === 0 && <span className="text-caption text-strata-dim">No open positions.</span>}
      {positions && totals && positions.groups.length > 0 && (
        <>
          <span className="text-caption text-strata-dim">
            {positions.groups.length} {positions.groups.length === 1 ? "holding" : "holdings"}
          </span>
          <span className="text-caption text-strata-dim">
            worth{" "}
            <span data-testid="today-positions-worth" className="font-mono text-sm text-strata-hi">
              {totals.value.value === null ? "—" : usd(totals.value.value)}
            </span>
          </span>
          <span className="text-caption text-strata-dim">
            open P&amp;L{" "}
            <span
              data-testid="today-positions-pnl"
              className={`font-mono text-sm ${pnl === null || Math.round(pnl) === 0 ? "text-strata-hi" : pnl > 0 ? "text-strata-pos" : "text-strata-neg"}`}
            >
              {pnl === null ? "—" : signedUsd(pnl)}
            </span>
          </span>
          {without.length > 0 && <span className="text-caption text-strata-neg">without {without.join(", ")}: no live figure</span>}
          {positions.stale && <span className="text-caption text-strata-neg">tastytrade isn&rsquo;t answering: the last copy read</span>}
        </>
      )}
    </section>
  );
}

export default function TodayPage() {
  const ownerKey = useOwnerKey();
  return (
    <div className="mx-auto w-full max-w-screen-xl px-3 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="mb-5">
        <h1 data-testid="today-title" className="font-mono text-xl text-strata-hi">Today</h1>
        <p className="mt-1 text-caption text-strata-dim">The index ETFs&rsquo; options at a glance. Each card opens its options page.</p>
      </header>
      {ownerKey && <PositionsLine ownerKey={ownerKey} />}
      <div className="grid gap-4 lg:grid-cols-3">
        {INDEX_CARDS.map((card) => (
          <IndexCard key={card.symbol} symbol={card.symbol} tracks={card.tracks} />
        ))}
      </div>
      {/* tastytrade's figures, so the owner's alone (ADR 0009). */}
      {ownerKey && <WatchlistScreener ownerKey={ownerKey} />}
      <p className="mt-6 text-caption text-strata-muted">
        From Yahoo&rsquo;s option chains through our own IV code, about 15 minutes delayed in a session. Realized is the last 20 sessions&rsquo; moves; the expected move is one standard deviation to the expiry nearest 30 days.
      </p>
    </div>
  );
}
