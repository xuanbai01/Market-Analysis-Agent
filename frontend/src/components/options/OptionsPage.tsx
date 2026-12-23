/**
 * OptionsPage — /options/:ticker (ADR 0008). What the option prices say:
 * headline figures, the expected-move cone, the term structure, the next
 * report's implied move against past ones, one expiry at a time (smile,
 * open interest, chain), a strategy builder on that expiry, and a cited AI
 * read of the figures. Signed in only; not in the public demo.
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";

import { fetchOptionsReport } from "../../lib/options-api";
import type { ExpirySummary, OptionsReport } from "../../lib/options-schemas";
import { GLOSSARY, acrossSentence, compactCount, coneSentence, daysLabel, openInterestHistorySentence, termSentence } from "../../lib/options-text";
import { pushRecent } from "../../lib/recent";
import { ROUTES } from "../../lib/routes";
import { ErrorBanner } from "../ErrorBanner";
import { WatchlistButton } from "../WatchlistButton";
import { InfoTip, money, pct, shortDate } from "./chart-kit";
import { drawsCone, drawsEarnings, drawsTerm } from "./draws";
import { AcrossExpiries, drawsAcross } from "./AcrossExpiries";
import { EarningsMoves } from "./EarningsMoves";
import { ExpectedMoveCone } from "./ExpectedMoveCone";
import { ExpirySection } from "./ExpirySection";
import { IvHistoryPanel } from "./IvHistoryPanel";
import { WholeChainPanel } from "./WholeChainPanel";
import { OpenInterestHistory } from "./OpenInterestHistory";
import { OptionsReadCard } from "./OptionsReadCard";
import { Panel } from "./Panel";
import { TermStructureChart } from "./TermStructureChart";
import { useSignOutOn401 } from "./useSignOutOn401";

// The backend's rules (options_analysis): a percentile from 63 stored
// sessions, over the last 252.
const PERCENTILE_SESSIONS = 63;
const HISTORY_WINDOW = 252;

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

function asOf(report: OptionsReport): string {
  const when = new Date(report.quoted_at);
  const time = when.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const day = when.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  return report.at_close
    ? `Quotes from the last close (${day}, ${time} ET)`
    : `Quotes about 15 minutes delayed (${day}, ${time} ET)`;
}

function daysBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / 86_400_000;
}

function Tile({ label, value, sub, info }: { label: string; value: string; sub?: string; info: string }) {
  return (
    <div className="rounded-md border border-strata-border bg-strata-surface p-4">
      <p className="text-label text-strata-muted">
        {label}
        <InfoTip label={label} text={info} />
      </p>
      <p className="mt-1 font-mono text-lg text-strata-hi">{value}</p>
      {sub && <p className="mt-0.5 text-caption text-strata-dim">{sub}</p>}
    </div>
  );
}

function ivSub(report: OptionsReport): string | undefined {
  const parts = [
    report.rv20 !== null ? `vs ${pct(report.rv20)} realized` : null,
    report.iv30 !== null && report.iv30_extrapolated ? "extrapolated" : null,
  ].filter((s) => s !== null);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function Tiles({ report }: { report: OptionsReport }) {
  const { history, chain } = report;
  const nearest = report.expiries.find((e) => e.expiry === chain?.expiry);
  const ivRank =
    history.percentile !== null
      ? `percentile of the last ${Math.min(history.sessions, HISTORY_WINDOW)} sessions`
      : history.sessions < PERCENTILE_SESSIONS
        ? `Collecting: ${history.sessions} of ${PERCENTILE_SESSIONS} sessions`
        : "No IV30 today to rank";
  return (
    <div data-testid="options-tiles" className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Tile
        label={report.at_close ? "Close" : "Price"}
        value={report.spot !== null ? money(report.spot) : "—"}
        sub={report.at_close ? "last close" : "15 min delayed"}
        info={GLOSSARY.spot}
      />
      <Tile label="Implied vol, 30 days" value={report.iv30 !== null ? pct(report.iv30) : "—"} sub={ivSub(report)} info={GLOSSARY.iv30} />
      <Tile
        label="IV vs its past"
        value={history.percentile !== null ? ordinal(Math.round(history.percentile)) : "—"}
        sub={ivRank}
        info={GLOSSARY.ivHistory}
      />
      <Tile
        label="Expected move"
        value={nearest ? `±${pct(nearest.expected_move)}` : "—"}
        sub={nearest ? `by ${shortDate(nearest.expiry)}` : undefined}
        info={GLOSSARY.expectedMove}
      />
      <Tile
        label="Put premium"
        value={report.skew25 !== null ? `${(report.skew25 * 100).toFixed(1)} pts` : "—"}
        sub="25Δ put IV − call IV"
        info={GLOSSARY.skew}
      />
      <Tile
        label="Puts per call"
        value={report.put_call_open_interest !== null ? report.put_call_open_interest.toFixed(2) : "—"}
        sub="by open interest"
        info={GLOSSARY.putCall}
      />
    </div>
  );
}

/** The expected move at the expiries nearest a week, a month and a quarter. */
function coneStats(expiries: ExpirySummary[]): { label: string; value: string }[] {
  const picked = new Map<string, ExpirySummary>();
  for (const target of [7, 30, 90]) {
    const best = expiries.reduce<ExpirySummary | undefined>(
      (b, e) => (b === undefined || Math.abs(e.days - target) < Math.abs(b.days - target) ? e : b),
      undefined,
    );
    if (best) picked.set(best.expiry, best);
  }
  return [...picked.values()]
    .sort((a, b) => a.days - b.days)
    .map((e) => ({
      label: `${shortDate(e.expiry)} (${daysLabel(e.days)})`,
      value: `±${pct(e.expected_move)} · ${money(e.low)}–${money(e.high)}`,
    }));
}

function termStats(report: OptionsReport): { label: string; value: string }[] {
  const rows = [
    { label: "Implied vol, 30 days", value: report.iv30 },
    { label: "Implied vol, 90 days", value: report.iv90 },
    { label: "Realized vol, 20 sessions", value: report.rv20 },
    { label: "Realized vol, 60 sessions", value: report.rv60 },
  ];
  return rows.filter((r) => r.value !== null).map((r) => ({ label: r.label, value: pct(r.value as number) }));
}

function openInterestStats(report: OptionsReport): { label: string; value: string }[] {
  const history = report.open_interest_history;
  const last = history[history.length - 1];
  if (!last) return [];
  return [
    { label: "Calls open", value: compactCount(last.call) },
    { label: "Puts open", value: compactCount(last.put) },
    { label: "Put/call", value: last.call ? (last.put / last.call).toFixed(2) : "—" },
    { label: "Sessions recorded", value: `${history.length} since ${shortDate(history[0].date)}` },
  ];
}

export default function OptionsPage() {
  const { ticker } = useParams<{ ticker: string }>();
  const symbol = (ticker ?? "").toUpperCase();
  const query = useQuery({
    queryKey: ["options", symbol],
    queryFn: () => fetchOptionsReport(symbol),
    enabled: symbol.length > 0,
    staleTime: 5 * 60_000,
  });

  const report = query.data;
  const unauthorized = useSignOutOn401(query.error);

  // Once a report comes back the ticker is real (a typo is a 404): it
  // joins the recent list that search shows and Options opens.
  useEffect(() => {
    if (report) pushRecent(symbol);
  }, [report, symbol]);
  const eventDays =
    report?.earnings?.reaction_date ? daysBetween(report.quoted_at, report.earnings.reaction_date) : null;
  // A panel only for a chart that will draw (each chart's own check).
  const cone = report && report.spot !== null && drawsCone(report.expiries) ? report.spot : null;
  const term = report !== undefined && drawsTerm(report.expiries);

  return (
    <div className="mx-auto w-full max-w-screen-2xl px-6 py-8 lg:px-8 xl:px-10">
      <div className="flex items-start justify-between gap-3">
        <h1 data-testid="options-title" className="font-mono text-xl text-strata-hi">
          {symbol} options
        </h1>
        <div className="flex items-center gap-2">
          <Link
            to={ROUTES.symbol(symbol)}
            className="rounded-md border border-strata-border px-2 py-1 text-label text-strata-dim hover:border-strata-highlight hover:text-strata-hi"
          >
            Research dashboard
          </Link>
          <WatchlistButton ticker={symbol} />
        </div>
      </div>
      {report?.name && <p className="text-sm text-strata-dim">{report.name}</p>}
      {report && (
        <p data-testid="options-asof" className="mb-6 text-caption text-strata-muted">
          {asOf(report)}
        </p>
      )}

      {query.isPending && (
        <p data-testid="options-loading" className="mt-6 font-mono text-sm text-strata-dim">
          Reading the option chains for {symbol}…
        </p>
      )}
      {query.error && !unauthorized && <ErrorBanner error={query.error} />}

      {report && report.status !== "ok" && (
        <p data-testid="options-empty" className="mt-6 text-sm text-strata-dim">
          {report.status === "no_options"
            ? `${symbol} lists no options.`
            : `No two-sided quotes to price for ${symbol}: its options trade too thinly.`}
        </p>
      )}
      {/* tastytrade's history doesn't depend on Yahoo's chain, which can come
          back one-sided overnight: the owner still gets it. */}
      {report && report.status === "no_usable_quotes" && (
        <div className="mt-6">
          <IvHistoryPanel symbol={symbol} />
          <WholeChainPanel symbol={symbol} />
        </div>
      )}

      {report && report.status === "ok" && (
        <>
          <Tiles report={report} />
          <OptionsReadCard symbol={symbol} quotedAt={report.quoted_at} />
          <div className={`grid gap-6 ${cone !== null && term ? "xl:grid-cols-2" : ""}`}>
            {cone !== null && (
              <Panel
                title="Expected move, one standard deviation"
                testId="options-cone-panel"
                info={GLOSSARY.cone}
                summary={coneSentence(report.expiries, cone)}
                stats={coneStats(report.expiries)}
              >
                <ExpectedMoveCone expiries={report.expiries} spot={cone} eventDays={eventDays} />
              </Panel>
            )}
            {term && (
              <Panel
                title="Term structure: at-the-money IV"
                testId="options-term-panel"
                info={GLOSSARY.term}
                summary={termSentence(report.expiries)}
                stats={termStats(report)}
              >
                <TermStructureChart expiries={report.expiries} rv20={report.rv20} />
              </Panel>
            )}
          </div>
          <IvHistoryPanel symbol={symbol} />
          {report.earnings && drawsEarnings(report.earnings) && (
            <Panel title="Earnings" info={GLOSSARY.earnings}>
              <EarningsMoves earnings={report.earnings} />
            </Panel>
          )}
          {drawsAcross(report.expiries) && (
            <Panel
              title="Across expiries"
              testId="options-across-panel"
              info={GLOSSARY.acrossExpiries}
              summary={acrossSentence(report.expiries)}
            >
              <AcrossExpiries expiries={report.expiries} price={report.spot} />
            </Panel>
          )}
          <WholeChainPanel symbol={symbol} />
          {report.open_interest_history.length > 0 && (
            <Panel
              title="Open interest, all expiries"
              testId="options-oi-history-panel"
              info={GLOSSARY.openInterestHistory}
              summary={openInterestHistorySentence(report.open_interest_history)}
              stats={openInterestStats(report)}
            >
              <OpenInterestHistory history={report.open_interest_history} />
            </Panel>
          )}
          {report.chain && (
            <ExpirySection
              symbol={symbol}
              listed={report.listed_expiries}
              initial={report.chain}
              spot={report.spot}
              quotedAt={report.quoted_at}
              skew25={report.skew25}
            />
          )}
        </>
      )}

      {report && (
        <p data-testid="options-disclaimer" className="mt-4 text-caption text-strata-muted">
          Figures come from option prices about 15 minutes delayed (the last close outside market hours); IVs are ours
          (Black-76 on the forward), and any probability is risk-neutral. Analysis, not advice.
        </p>
      )}
    </div>
  );
}
