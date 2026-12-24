/**
 * ExpirySection — pick an expiry; see its smile, open interest by strike
 * and the near-the-money chain, and build a strategy on it. The report
 * carries the expiry nearest 30 days; any other is read on demand
 * (/v1/options/{symbol}/chain/{expiry}).
 *
 * With the owner key, a Live switch reads the expiry at tastytrade's live
 * quotes instead (/v1/owner/options/{symbol}/live/{expiry}, ADR 0009):
 * the same charts, table and strategy builder, priced live, refreshed every
 * 15 seconds while the tab shows, labelled with the quotes' age. When live
 * quotes fail the delayed chain stays, with the reason.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ApiError } from "../../lib/api";
import { fetchOptionsChain } from "../../lib/options-api";
import { clearOwnerKey, useOwnerKey } from "../../lib/owner";
import { useNow } from "../../lib/use-now";
import { fetchLiveChain } from "../../lib/owner-api";
import type { ChainRow, EarningsBlock, ExpiryChain, Positioning } from "../../lib/options-schemas";
import {
  GLOSSARY,
  type Sentence,
  compactUsd,
  daysUntil,
  deltaSentence,
  expiryKind,
  expiryLabel,
  gammaSentence,
  maxPainSentence,
  openInterestSentence,
  positioningSentence,
  smileSentence,
} from "../../lib/options-text";
import { ErrorBanner } from "../ErrorBanner";
import { InfoTip, SentenceText, StatsTable, money, pct, shortDate } from "./chart-kit";
import { ExposureChart } from "./ExposureChart";
import { TopOpenInterest } from "./TopOpenInterest";
import { OpenInterestChart } from "./OpenInterestChart";
import { Panel } from "./Panel";
import { SmileChart } from "./SmileChart";
import { StrategyBuilder } from "./StrategyBuilder";
import { useSignOutOn401 } from "./useSignOutOn401";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

interface Props {
  symbol: string;
  listed: string[];
  initial: ExpiryChain;
  spot: number | null;
  quotedAt: string;
  // The 25-delta skew of the report's own expiry (the one nearest 30 days).
  skew25: number | null;
  // The stock's next report, for the strategy's pre-trade check; null for a fund.
  earnings: EarningsBlock | null;
}

const dash = "—";
// A zero bid beside an offer is a price (nobody bids); a zero ask is no
// offer at all, so a dash, as is a bid where neither side quotes.
const bid = (v: number, ask: number) => (v > 0 || ask > 0 ? v.toFixed(2) : dash);
const ask = (v: number) => (v > 0 ? v.toFixed(2) : dash);
const iv = (v: number | null) => (v === null ? dash : pct(v));
const delta = (v: number | null) => (v === null ? dash : v.toFixed(2));
const strike = (k: number) => (Number.isInteger(k) ? k.toFixed(0) : k.toFixed(2));
const LIVE_REFRESH_MS = 15_000;
const AGE_TICK_MS = 5_000;

/** "3s", "2m": how long ago tastytrade's newest quote was. */
function quoteAge(updatedAt: string, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(updatedAt).getTime()) / 1000));
  return seconds < 90 ? `${seconds}s` : seconds < 5400 ? `${Math.round(seconds / 60)}m` : `${Math.round(seconds / 3600)}h`;
}

export function ExpirySection({ symbol, listed, initial, spot, quotedAt, skew25, earnings }: Props) {
  // The report's expiry unless the reader picked another that is still
  // listed: a refetch that rolls the report's expiry forward is followed.
  const [picked, setPicked] = useState<string | null>(null);
  const expiry = picked !== null && listed.includes(picked) ? picked : initial.expiry;
  const query = useQuery({
    queryKey: ["options-chain", symbol, expiry],
    queryFn: () => fetchOptionsChain(symbol, expiry),
    enabled: expiry !== initial.expiry,
    staleTime: 5 * 60_000,
  });
  const delayed = expiry === initial.expiry ? initial : query.data;
  const unauthorized = useSignOutOn401(query.error);
  // An error belongs to an expiry read on demand; once the report's own
  // chain is that expiry, it no longer applies.
  const failed = expiry !== initial.expiry && !unauthorized ? query.error : null;

  const ownerKey = useOwnerKey();
  const [live, setLive] = useState(false);
  const liveOn = live && ownerKey !== null;
  const liveQuery = useQuery({
    queryKey: ["owner-live-chain", symbol, expiry],
    queryFn: () => fetchLiveChain(ownerKey as string, symbol, expiry),
    enabled: liveOn,
    // An expiry tastytrade doesn't list (422) won't be listed 15 s later: stop asking.
    refetchInterval: (q) => (liveOn && !(q.state.error instanceof ApiError && q.state.error.status === 422) ? LIVE_REFRESH_MS : false),
    gcTime: 0, // tastytrade's quotes leave memory with the view
    retry: false,
  });
  const liveUnauthorized = useSignOutOn401(liveQuery.error); // a stale sign-in, as for the delayed chain
  // Only a 403 says the key is wrong here: a 404 can't be told from a route
  // the backend doesn't have yet (a deploy in flight). /positions and
  // /trades handle a server with no owner key.
  const liveRefused = liveQuery.error instanceof ApiError && liveQuery.error.status === 403;
  const now = useNow(AGE_TICK_MS, liveOn); // the quotes' age keeps counting between reads
  useEffect(() => {
    if (liveRefused) clearOwnerKey();
  }, [liveRefused]);
  // A failed read drops back to the delayed chain: TanStack keeps the last
  // live copy, which mustn't stay on screen as if it were live.
  const liveChain = liveOn && !liveQuery.isError ? (liveQuery.data ?? null) : null;
  const chain = liveChain?.chain ?? delayed;
  // Open interest is the day's figure and live quotes cover only the strikes
  // near the price: while live, open interest and positioning come from the
  // whole delayed chain or not at all (#130's AI review).
  const day = liveChain ? delayed : chain;
  const price = liveChain?.spot ?? spot;

  return (
    <>
      <Panel title="One expiry" info="Pick an expiry to see its smile, its open interest by strike and the chain near the money.">
        <div data-testid="options-expiry-section">
          <label className="mb-4 flex flex-wrap items-center gap-2 text-caption text-strata-dim">
            Expiry
            <select
              data-testid="options-expiry-select"
              value={expiry}
              onChange={(e) => setPicked(e.target.value)}
              className="max-w-full rounded-md border border-strata-border bg-strata-canvas px-2 py-1 text-strata-fg"
            >
              {listed.map((d) => (
                <option key={d} value={d}>
                  {expiryLabel(d, daysUntil(quotedAt, d))}
                </option>
              ))}
            </select>
            {chain && <span>forward ${chain.forward.toFixed(2)} · {expiryKind(chain.expiry)}</span>}
            {ownerKey !== null && (
              <button
                type="button"
                data-testid="options-live-toggle"
                aria-pressed={live}
                onClick={() => setLive(!live)}
                className={`ml-auto rounded border px-2 py-0.5 ${live ? "border-strata-highlight text-strata-hi" : "border-strata-border text-strata-dim hover:text-strata-hi"}`}
              >
                {live ? "Live ✓" : "Live"}
              </button>
            )}
          </label>
          {liveOn && (
            <p data-testid="options-live-status" className="mb-2 text-caption text-strata-muted">
              {liveChain ? (
                <>Live · tastytrade · {liveChain.updated_at ? `quotes ${quoteAge(liveChain.updated_at, now)} old` : "quote time unknown"} · shown to you only</>
              ) : liveQuery.error && !liveRefused && !liveUnauthorized ? (
                <span className="text-strata-neg">
                  Live quotes unavailable: {liveQuery.error instanceof ApiError ? liveQuery.error.title.replace(/\.$/, "") : "tastytrade didn't answer"}. Showing the delayed chain.
                </span>
              ) : (
                "Reading tastytrade's quotes…"
              )}
            </p>
          )}
          {query.isFetching && <p className="text-caption text-strata-muted">Reading {shortDate(expiry, true)}…</p>}
          {failed && <ErrorBanner error={failed} />}
          {chain && (
            <>
              <div className="grid gap-6 lg:grid-cols-2">
                <ChartBlock
                  title="IV by strike"
                  info={GLOSSARY.smile}
                  sentence={chain.expiry === initial.expiry && !liveChain ? smileSentence(skew25) : null}
                  testId="options-smile-block"
                >
                  <SmileChart chain={chain} />
                </ChartBlock>
                {day ? (
                  <ChartBlock
                    title={liveChain ? "Open interest by strike · the day's figures, delayed" : "Open interest by strike"}
                    info={GLOSSARY.openInterest}
                    sentence={openInterestWords(day, price)}
                    testId="options-oi-block"
                  >
                    <OpenInterestChart chain={day} spot={price} />
                  </ChartBlock>
                ) : (
                  <p data-testid="options-oi-missing" className="self-center text-sm text-strata-dim">
                    {query.isFetching
                      ? "Reading the day's open interest from the delayed chain…"
                      : "Open interest comes with the delayed chain, which couldn't be read for this expiry: the live quotes cover only the strikes near the price."}
                  </p>
                )}
              </div>
              {day && <WholePositioning chain={day} price={price} />}
              <ChainTable chain={chain} />
            </>
          )}
        </div>
      </Panel>
      {chain && (
        <Panel title={`Strategy, ${shortDate(chain.expiry, true)} expiry`} testId="options-strategy-panel">
          {/* Keyed on the expiry: a new chain starts its template over. */}
          <StrategyBuilder
            key={chain.expiry}
            chain={chain}
            check={{ symbol, spot: price, quotedAt: liveChain?.quoted_at ?? quotedAt, earnings }}
          />
        </Panel>
      )}
    </>
  );
}

/** A chart inside the expiry panel, with its own small title, ⓘ, takeaway and stats. */
function ChartBlock({
  title, info, sentence, testId, stats, children,
}: {
  title: string;
  info: string;
  sentence: Sentence | null;
  testId: string;
  stats?: { label: string; value: string }[];
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <h3 className="mb-1 text-label text-strata-muted">
        {title}
        <InfoTip label={title} text={info} />
      </h3>
      {sentence && (
        <p data-testid={`${testId}-summary`} className="mb-2 text-sm leading-relaxed text-strata-fg">
          <SentenceText sentence={sentence} />
        </p>
      )}
      {children}
      {stats && <StatsTable rows={stats} testId={`${testId}-stats`} />}
    </div>
  );
}

const maybeMoney = (v: number | null) => (v === null ? "—" : money(v));

/** Where the expiry's open interest sits: the largest contracts, gamma and
 * delta exposure by strike, with the dealer assumption stated. */
function openInterestWords(chain: ExpiryChain, price: number | null) {
  return chain.positioning ? maxPainSentence(chain.positioning, price) : openInterestSentence(chain);
}

function WholePositioning({ chain, price }: { chain: ExpiryChain; price: number | null }) {
  return chain.positioning ? <PositioningBlock expiry={chain.expiry} p={chain.positioning} price={price} /> : null;
}

function PositioningBlock({ expiry, p, price }: { expiry: string; p: Positioning; price: number | null }) {
  if (p.call_open_interest + p.put_open_interest === 0) return null;
  return (
    <div data-testid="options-positioning" className="mt-6 border-t border-strata-border pt-5">
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartBlock
          title="Largest open interest"
          info={`${GLOSSARY.topOpenInterest} ${GLOSSARY.walls}`}
          sentence={positioningSentence(p, expiry)}
          testId="options-top-oi-block"
          stats={[
            { label: "Calls open", value: p.call_open_interest.toLocaleString("en-US") },
            { label: "Puts open", value: p.put_open_interest.toLocaleString("en-US") },
            { label: "Put/call", value: p.put_call === null ? "—" : p.put_call.toFixed(2) },
            { label: "Max pain", value: maybeMoney(p.max_pain) },
            { label: "Call wall", value: maybeMoney(p.call_wall) },
            { label: "Put wall", value: maybeMoney(p.put_wall) },
          ]}
        >
          <TopOpenInterest expiry={expiry} top={p.top} />
        </ChartBlock>
        <ChartBlock
          title="Gamma exposure by strike"
          info={GLOSSARY.gamma}
          sentence={gammaSentence(p)}
          testId="options-gex-block"
          stats={[
            { label: "Net, per 1% move", value: compactUsd(p.net_gex) },
            { label: "Calls / puts", value: `${compactUsd(p.call_gex)} / ${compactUsd(p.put_gex)}` },
            { label: "Gamma flip", value: maybeMoney(p.gamma_flip) },
          ]}
        >
          <ExposureChart positioning={p} field="gex" price={price} testId="options-gex" />
        </ChartBlock>
        <ChartBlock
          title="Delta exposure by strike"
          info={GLOSSARY.delta}
          sentence={deltaSentence(p)}
          testId="options-dex-block"
          stats={[
            { label: "Net, per 1% move", value: compactUsd(p.net_dex) },
            { label: "Calls / puts", value: `${compactUsd(p.call_dex)} / ${compactUsd(p.put_dex)}` },
          ]}
        >
          <ExposureChart positioning={p} field="dex" price={price} testId="options-dex" />
        </ChartBlock>
        <p data-testid="options-positioning-assumption" className="self-end text-caption leading-relaxed text-strata-muted">
          {p.assumption} Exposures are in dollars per 1% move of the stock, from open interest and our own IVs.
        </p>
      </div>
    </div>
  );
}

function ChainTable({ chain }: { chain: ExpiryChain }) {
  if (chain.rows.length === 0) return null;
  const atm = chain.rows.reduce((best, r) => (Math.abs(r.strike - chain.forward) < Math.abs(best.strike - chain.forward) ? r : best));
  const cell = "px-2 py-1 text-right";
  const side = (r: ChainRow, call: boolean) => {
    const usable = call ? r.call_usable : r.put_usable;
    const values = call
      ? [bid(r.call_bid, r.call_ask), ask(r.call_ask), iv(r.call_iv), delta(r.call_delta), r.call_open_interest.toLocaleString("en-US"), r.call_volume.toLocaleString("en-US")]
      : [bid(r.put_bid, r.put_ask), ask(r.put_ask), iv(r.put_iv), delta(r.put_delta), r.put_open_interest.toLocaleString("en-US"), r.put_volume.toLocaleString("en-US")];
    const ids = ["bid", "ask", "iv"];
    return values.map((v, i) => (
      <td
        key={i}
        className={`${cell} ${usable ? "text-strata-fg" : "text-strata-muted"}`}
        data-testid={i < ids.length ? `options-chain-${call ? "call" : "put"}-${ids[i]}` : undefined}
      >
        {v}
      </td>
    ));
  };
  const heads = ["Bid", "Ask", "IV", "Δ", "OI", "Vol"];
  return (
    <div className={`mt-6 overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("Option chain")}>
      <table data-testid="options-chain-table" className="w-full font-mono text-xs tabular-nums">
        <thead className="text-strata-muted">
          <tr>
            <th colSpan={6} className="pb-1 text-center">Calls</th>
            <th />
            <th colSpan={6} className="pb-1 text-center">Puts</th>
          </tr>
          <tr className="border-b border-strata-border">
            {heads.map((h) => <th key={`c${h}`} className={cell}>{h}</th>)}
            <th className="px-3 py-1 text-center">Strike</th>
            {heads.map((h) => <th key={`p${h}`} className={cell}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {chain.rows.map((r) => (
            <tr
              key={r.strike}
              data-testid="options-chain-row"
              data-atm={r === atm ? "true" : "false"}
              className={r === atm ? "bg-strata-raise" : "border-b border-strata-border/40"}
            >
              {side(r, true)}
              <td data-testid="options-chain-strike" className="px-3 py-1 text-center text-strata-hi">
                {strike(r.strike)}
              </td>
              {side(r, false)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-caption text-strata-muted">
        Grey: no two-sided quote within the spread rule, so no IV. Δ is forward delta from the smile.
      </p>
    </div>
  );
}
