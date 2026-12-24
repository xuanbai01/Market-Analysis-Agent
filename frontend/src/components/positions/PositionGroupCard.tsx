/**
 * One underlying's positions, read at a glance: the legs as chips, the P&L
 * since opened as the headline, badges for the expiry, a report before it
 * and the quotes' age; the payoff with a what-if, max pain and the walls
 * marked on it; the chance of profit as two bars (what option prices imply,
 * how often history moved that far) and the exposure as figures. The legs
 * table and every figure in words sit under the card's details. Context
 * comes from the options page's own routes, shared through the query cache.
 * Every sentence is written in code; none advises.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { ApiError, fetchMarketPrices } from "../../lib/api";
import { MAX_CONTEXT, untrackedChain, untrackedReport } from "../../lib/positions-queries";
import { smileOf } from "../../lib/options-strategy";
import { GLOSSARY, dateLabel, maxPainSentence, strikeLabel } from "../../lib/options-text";
import { ageLabel, asSentence, daysLeft as daysToExpiry, daysLeftLabel, earningsBefore, legChip, quoteAge, scenarioCaption } from "../../lib/positions-glance";
import type { PositionGroup, PositionLeg } from "../../lib/owner-schemas";
import {
  type Market,
  NO_CHANGE,
  type Scenario,
  costBasis,
  firstExpiry,
  greeks,
  historicalShare,
  markValue,
  modelled,
  pnlInScenario,
  profitChance,
  sessionsUntil,
  yearsTo,
} from "../../lib/positions-math";
import {
  earningsSentence,
  greeksSentence,
  groupSentence,
  historySentence,
  legLabel,
  marketSentence,
  scenarioSentence,
  signedUsd,
  usd,
} from "../../lib/positions-text";
import { ROUTES } from "../../lib/routes";
import { InfoTip, SentenceText, money } from "../options/chart-kit";
import { Badge, Chip, ExposurePanel, OddsPanel, PnlFigure, WhatIfFigure } from "./PositionGlance";
import { PositionPayoffChart } from "./PositionPayoffChart";
import { RollPanel } from "./RollPanel";
import { useOwnerKey } from "../../lib/owner";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const AN_HOUR = 60 * 60_000;
/** What the walls are, against the price the chain was read at: the card prices at the live mark,
 * which can sit on the other side of a wall (#188's review). */
const wallsLine = (chainPrice: number | null) =>
  `the strike above the chain's price${chainPrice === null ? "" : ` (${money(chainPrice)})`} with the most calls open, and the one below it with the most puts.`;

const num = (v: number | null | undefined, digits = 2) => (v === null || v === undefined ? "—" : v.toFixed(digits));

function LegsTable({ legs, now }: { legs: PositionLeg[]; now: Date }) {
  return (
    <div className={`overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("Legs")}>
      <table className="mb-3 w-full min-w-[520px] font-mono text-xs" data-testid="position-legs">
        <thead className="text-left font-sans text-label text-strata-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Position</th>
            <th className="py-1 pr-3 text-right font-normal">Opened at</th>
            <th className="py-1 pr-3 text-right font-normal">Mark</th>
            <th className="py-1 pr-3 text-right font-normal">P&amp;L</th>
            <th className="py-1 pr-3 text-right font-normal">IV</th>
            <th className="py-1 text-right font-normal">Quote</th>
          </tr>
        </thead>
        <tbody>
          {legs.map((leg) => {
            const mark = leg.quote?.mark ?? null;
            const pnl = mark === null || leg.average_open === null ? null : (mark - leg.average_open) * leg.quantity * leg.multiplier;
            return (
              <tr key={`${leg.account}-${leg.symbol}`} className="border-t border-strata-line text-strata-fg">
                <td className="py-1 pr-3 font-sans">{legLabel(leg)}</td>
                <td className="py-1 pr-3 text-right">{num(leg.average_open)}</td>
                <td className="py-1 pr-3 text-right">{num(mark)}</td>
                <td className={`py-1 pr-3 text-right ${pnl === null ? "" : pnl >= 0 ? "text-strata-pos" : "text-strata-neg"}`}>{pnl === null ? "—" : signedUsd(pnl)}</td>
                <td className="py-1 pr-3 text-right">{leg.quote?.iv == null ? "—" : `${(leg.quote.iv * 100).toFixed(1)}%`}</td>
                <td className="py-1 text-right font-sans text-strata-muted">{leg.quote ? `${ageLabel(leg.quote.updated_at, now)} ago` : "none"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string;
}) {
  return (
    <label className="flex min-w-[9rem] flex-1 flex-col gap-1 text-caption text-strata-dim">
      <span>
        {label}: <span className="text-strata-hi">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  );
}

const signedPct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
const signedPts = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)} pts`;

function Line({ sentence, testId }: { sentence: ReturnType<typeof marketSentence>; testId: string }) {
  if (!sentence) return null;
  return (
    <p data-testid={testId} className="text-sm leading-relaxed text-strata-fg">
      <SentenceText sentence={sentence} />
    </p>
  );
}


/** ``now`` ticks the quote ages; ``valuedAt`` is when the legs are valued
 * from (the close the marks are from, outside a session). */
export function PositionGroupCard({
  group,
  now,
  valuedAt,
  withContext,
}: {
  group: PositionGroup;
  now: Date;
  valuedAt: Date;
  withContext: boolean;
}) {
  const expiry = firstExpiry(group);
  const hasOptions = expiry !== null;
  const reads = hasOptions && withContext;
  // Shared with the digest (`lib/positions-queries`): untracked, under keys of their own.
  const report = useQuery(untrackedReport(group.symbol, reads));
  const chain = useQuery(untrackedChain(group.symbol, expiry, reads && report.isSuccess));
  const prices = useQuery({
    queryKey: ["prices", group.symbol, "5Y"],
    queryFn: () => fetchMarketPrices(group.symbol, "5Y"),
    staleTime: AN_HOUR,
    enabled: reads,
    retry: false,
  });
  const [scenario, setScenario] = useState<Scenario>(NO_CHANGE);
  const [rolling, setRolling] = useState(false);
  const ownerKey = useOwnerKey();

  const spot = group.quote?.mark || report.data?.spot || null; // a mark of 0 (a halted stock) is no price
  const rate = report.data?.rate ?? 0;
  const yahooSpot = report.data?.spot ?? null;
  // A route that failed leaves gaps in the card: say so rather than drop them quietly.
  const contextError = [report.error, chain.error].find((e) => e && !(e instanceof ApiError && e.status === 401));
  // While a read of the chain has failed, an earlier copy isn't drawn: nothing on the card contradicts the note.
  const chainData = contextError ? null : (chain.data ?? null);
  const carry =
    chainData && yahooSpot && chainData.days > 0 ? Math.log(chainData.forward / yahooSpot) / (chainData.days / 365) : rate;
  const market: Market | null = spot === null ? null : { spot, rate, carry, now: valuedAt };
  const value = markValue(group);
  const cost = costBasis(group);
  const g = spot === null ? null : greeks(group, spot);
  const smile = chainData ? smileOf(chainData) : null;
  const sigma = chainData?.atm_iv && expiry ? chainData.atm_iv * Math.sqrt(yearsTo(expiry, valuedAt, group.legs)) : null;
  const sessions = expiry ? sessionsUntil(expiry, valuedAt, group.legs) : 0;
  const closes = prices.data?.prices.map((p) => p.close) ?? [];
  const daysLeft = expiry ? daysToExpiry(expiry, valuedAt, group.legs) : 0;
  const spread = group.expiries.length > 1;
  const maxPain = chainData?.positioning ? maxPainSentence(chainData.positioning, spot) : null;
  const pnl = value === null || cost === null ? null : value - cost;
  const chance = market && smile ? profitChance(group, smile, market) : null;
  const history = market && expiry ? historicalShare(group, closes, sessions, market) : null;
  const earnings = report.data?.earnings ?? null;
  const reportSoon = earningsBefore(earnings, expiry);
  const quotes = quoteAge(group.legs, now);
  const positioning = chainData?.positioning ?? null;
  const marks = positioning
    ? [
        ...(positioning.max_pain !== null ? [{ key: "maxpain", label: "max pain", price: positioning.max_pain }] : []),
        ...(positioning.put_wall !== null ? [{ key: "putwall", label: "put wall", price: positioning.put_wall }] : []),
        ...(positioning.call_wall !== null ? [{ key: "callwall", label: "call wall", price: positioning.call_wall }] : []),
      ]
    : [];
  const scenarioPnl = market ? pnlInScenario(group, scenario, market) : null;


  return (
    <section
      id={`position-${group.underlying}`}
      data-testid="position-group"
      className="mb-6 min-w-0 scroll-mt-4 rounded-md border border-strata-border bg-strata-surface p-4 sm:p-5"
    >
      <header>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="mr-1 font-mono text-lg text-strata-hi">{group.underlying}</h2>
            {group.legs.map((leg) => (
              <Chip key={`${leg.account}-${leg.symbol}`}>{legChip(leg)}</Chip>
            ))}
          </div>
          <PnlFigure pnl={pnl} value={value === null ? null : usd(value)} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="position-badges">
            {expiry && (
              <Badge testId="position-badge-expiry" tone={daysLeft <= 7 ? "attention" : "plain"}>
                {dateLabel(expiry)} · {daysLeftLabel(daysLeft)}
              </Badge>
            )}
            {reportSoon && (
              <Badge testId="position-badge-earnings" tone="attention">
                Reports {dateLabel(reportSoon.date)}, before expiry{reportSoon.move !== null ? ` · ±${(reportSoon.move * 100).toFixed(1)}% implied` : ""}
              </Badge>
            )}
            <Badge testId="position-badge-quotes" tone={quotes.missing ? "warn" : "plain"}>
              {quotes.missing ? `${quotes.label} · a leg has none` : quotes.label}
            </Badge>
            {hasOptions && (
              <Link to={ROUTES.options(group.symbol)} className="ml-1 text-xs text-strata-highlight hover:underline">
                {group.symbol} options →
              </Link>
            )}
        </div>
      </header>

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0">
          {!modelled(group) && (
            <p className="text-xs text-strata-dim">An adjusted contract (not 100 plain shares) is listed but not modelled, so this position has no payoff chart.</p>
          )}
          {market && modelled(group) && (
            <>
              <PositionPayoffChart group={group} market={market} scenario={scenario} sigma={sigma} marks={marks} />
              {marks.length > 0 && positioning && (
                <p className="mt-1 text-caption text-strata-dim" data-testid="position-marks-note">
                  Max pain and the walls come from open interest
                  <InfoTip label="the walls" text={GLOSSARY.walls} testId="position-walls-info" />
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-4" data-testid="position-whatif">
                <Slider label={`${group.underlying} moves`} value={scenario.move} min={-0.3} max={0.3} step={0.01} format={signedPct} onChange={(move) => setScenario({ ...scenario, move })} />
                <Slider label="IV changes" value={scenario.ivShift} min={-0.2} max={0.2} step={0.01} format={signedPts} onChange={(ivShift) => setScenario({ ...scenario, ivShift })} />
                {daysLeft > 0 && (
                  <Slider label="Days pass" value={scenario.days} min={0} max={daysLeft} step={1} format={(d) => `${d}`} onChange={(days) => setScenario({ ...scenario, days })} />
                )}
              </div>
              <div className="mt-2">
                <WhatIfFigure pnl={scenarioPnl} caption={scenarioCaption(group.underlying, scenario)} />
              </div>
            </>
          )}
        </div>

        <aside className="space-y-5">
          {hasOptions && expiry && (withContext && !contextError ? (
            <OddsPanel
              expiryLabel={dateLabel(expiry)}
              market={chance}
              history={history}
              spread={spread}
            />
          ) : (
            <p data-testid={withContext ? "position-context-missing" : "position-context-skipped"} className="text-caption text-strata-dim">
              {withContext
                ? `${group.underlying}'s option data couldn't be read, so there's no chance of profit, max pain or walls here. ${asSentence(contextError instanceof ApiError ? contextError.title : "")}`
                : `Option context is read for the first ${MAX_CONTEXT} underlyings only, to stay within the hour's option lookups.`}
            </p>
          ))}
          {g && <ExposurePanel shares={g.deltaShares} perPercent={g.deltaDollars} perDay={g.thetaDay} perPoint={g.vegaPoint} />}
        </aside>
      </div>

      <details className="mt-4 border-t border-strata-line pt-3" data-testid="position-details">
        <summary className="cursor-pointer text-caption text-strata-dim hover:text-strata-hi">Legs, quotes and the figures in words</summary>
        <div className="mt-3 space-y-2">
          <LegsTable legs={group.legs} now={now} />
          <p className="text-sm leading-relaxed text-strata-fg" data-testid="position-group-summary">
            <SentenceText sentence={groupSentence(group, value, cost)} />
          </p>
          {g && <Line sentence={greeksSentence(g)} testId="position-greeks" />}
          {market && modelled(group) && (
            <p className="text-sm text-strata-fg" data-testid="position-whatif-summary">
              <SentenceText sentence={scenarioSentence(group.underlying, scenario, market.spot * (1 + scenario.move), scenarioPnl)} />
            </p>
          )}
          {market && <Line sentence={marketSentence(chance, expiry, spread)} testId="position-market" />}
          {market && expiry && <Line sentence={historySentence(group.underlying, history, sessions)} testId="position-history" />}
          <Line sentence={earningsSentence(group.underlying, earnings, expiry)} testId="position-earnings" />
          {maxPain && expiry && <Line sentence={[`${dateLabel(expiry)}: `, ...maxPain]} testId="position-maxpain" />}
          {positioning && (positioning.call_wall !== null || positioning.put_wall !== null) && (
            <p className="text-xs text-strata-dim" data-testid="position-walls">
              Walls: {positioning.call_wall !== null ? `calls ${strikeLabel(positioning.call_wall)}` : ""}
              {positioning.call_wall !== null && positioning.put_wall !== null ? ", " : ""}
              {positioning.put_wall !== null ? `puts ${strikeLabel(positioning.put_wall)}` : ""}: {wallsLine(yahooSpot)}
            </p>
          )}
        </div>
      </details>

      {hasOptions && (
        <div className="mt-3 border-t border-strata-line pt-3">
          <button
            type="button"
            aria-expanded={rolling}
            onClick={() => setRolling(!rolling)}
            data-testid="position-roll-toggle"
            className="text-caption text-strata-dim hover:text-strata-hi"
          >
            Roll this position
          </button>
          {/* Read from tastytrade only once asked. */}
          {rolling && ownerKey && <RollPanel ownerKey={ownerKey} group={group} />}
        </div>
      )}
    </section>
  );
}
