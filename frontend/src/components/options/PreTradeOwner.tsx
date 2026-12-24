/**
 * PreTradeOwner — the pre-trade check's owner side, with the owner key
 * (ADR 0010, feature 2; ADR 0009): the fees to open and close the strategy
 * at the owner's average per contract, against the most it can make, and
 * their record on its structure, its ticker and both, from the trade
 * journal's positions closed in full.
 *
 * Reads `/v1/owner/trades` under the trades page's query key, held in memory
 * only while it shows (`gcTime: 0`); a 403 forgets the key, as the Live
 * switch does. Nothing of it is stored or sent anywhere.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { ApiError } from "../../lib/api";
import type { Analysis } from "../../lib/options-strategy";
import { clearOwnerKey } from "../../lib/owner";
import { fetchOwnerTrades } from "../../lib/owner-api";
import type { OwnerTrades } from "../../lib/owner-schemas";
import { feeBasis, feeEstimate, feeRates, feeSentence, recordOn, recordText, structureOf } from "../../lib/pretrade-owner";
import { SentenceText } from "./chart-kit";
import { useSignOutOn401 } from "./useSignOutOn401";

const FIVE_MINUTES = 5 * 60_000;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const usd = (v: number) => `$${v.toFixed(2)}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// What the figure covers: with fills on one side only, it isn't the round trip.
const FEES_LABEL = { both: "Fees, at your average", open: "Fees to open, at your average", close: "Fees to close, at your average" } as const;

interface BodyProps {
  symbol: string;
  analysis: Analysis;
  /** The trades route's answer; null until read, or when it couldn't be (``error``). */
  trades: OwnerTrades | null;
  error: string | null;
}

export function PreTradeOwnerBody({ symbol, analysis, trades, error }: BodyProps) {
  if (trades === null) {
    return (
      <p data-testid="pretrade-owner-note" className="mt-4 text-caption text-strata-dim">
        {error ? `Your trades couldn't be read: ${error.replace(/\.$/, "")}.` : "Reading your trades…"}
      </p>
    );
  }
  const legs = analysis.priced.length;
  const rates = feeRates(trades.trades);
  const fees = feeEstimate(rates, legs, analysis.maxProfit);
  const basis = feeBasis(rates);
  const structure = structureOf(analysis.priced, analysis.cost);
  const record = recordOn(trades.journal.positions, structure, symbol);
  const rows: [string, string][] = [
    [capital(structure), recordText(record.structure)],
    [symbol, recordText(record.ticker)],
    ["Both", recordText(record.both)],
  ];
  const figure = fees.share !== null ? pct(fees.share) : fees.total !== null ? usd(fees.total) : null;
  const label = fees.covers === null ? "Fees" : `${FEES_LABEL[fees.covers]}${fees.share !== null ? " · of the most it can make" : ""}`;
  return (
    <div data-testid="pretrade-owner" className="mt-5 grid gap-5 md:grid-cols-2">
      <div data-testid="pretrade-fees">
        <p data-testid="pretrade-fees-label" className="text-label text-strata-muted">
          {label}
        </p>
        {figure && (
          <p data-testid="pretrade-fees-figure" className="mt-1 font-mono text-base text-strata-hi">
            {figure}
          </p>
        )}
        <p className="mt-1 text-caption text-strata-dim">
          <SentenceText sentence={feeSentence(fees, legs, analysis.maxProfit)} />
        </p>
        {basis && <p className="mt-1 text-caption text-strata-muted">{basis}</p>}
      </div>
      <div>
        <p className="text-label text-strata-muted">Your record, positions closed</p>
        <div className="mt-1.5 space-y-1">
          {rows.map(([label, text]) => (
            <div key={label} data-testid="pretrade-record-row" className="flex items-baseline justify-between gap-3 text-caption">
              <span className="text-strata-fg">{label}</span>
              <span className="text-right tabular-nums text-strata-hi">{text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The owner side, reading the owner's trades. */
export function PreTradeOwner({ ownerKey, symbol, analysis }: { ownerKey: string; symbol: string; analysis: Analysis }) {
  const query = useQuery({
    queryKey: ["owner-trades"],
    queryFn: () => fetchOwnerTrades(ownerKey),
    staleTime: FIVE_MINUTES,
    gcTime: 0, // gone from memory as soon as nothing shows it
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  // Only a 403 says the key is wrong, as on the Live switch: a 404 can't be told from a deploy in flight.
  const refused = query.error instanceof ApiError && query.error.status === 403;
  useEffect(() => {
    if (refused) clearOwnerKey();
  }, [refused]);
  if (unauthorized || refused) return null;
  const error = query.error ? (query.error instanceof ApiError ? query.error.title : "the server didn't answer") : null;
  return <PreTradeOwnerBody symbol={symbol} analysis={analysis} trades={query.data ?? null} error={error} />;
}
