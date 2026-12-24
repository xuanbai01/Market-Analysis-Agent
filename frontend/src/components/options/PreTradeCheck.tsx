/**
 * PreTradeCheck — "Before you trade", under the strategy builder's summary
 * (ADR 0010, feature 2): the chance of profit the options price beside how
 * often the stock's moves over the last five years would have ended in
 * profit by this expiry, and what's scheduled before it: the next report,
 * or for a fund the CPI, jobs and FOMC days with the moves priced for them.
 *
 * Reads the five years of closes the positions page reads, and a fund's
 * macro moves under the Macro events panel's own query, so the check adds
 * no options lookup. With the owner key, the owner's fees and record
 * (`PreTradeOwner`). Sentences in code (`lib/pretrade.ts`); none says what
 * to do.
 */
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";

import { fetchMarketPrices } from "../../lib/api";
import { weekdayLabel } from "../../lib/macro-text";
import type { EarningsBlock, MacroMoves } from "../../lib/options-schemas";
import type { Analysis, Basis } from "../../lib/options-strategy";
import { dateLabel } from "../../lib/options-text";
import { sessionsUntil } from "../../lib/positions-math";
import { historySentence } from "../../lib/positions-text";
import { macroBefore, macroNote, pastMovesFor, reportSentence } from "../../lib/pretrade";
import { useMacroMoves } from "../../lib/use-macro-moves";
import { useOwnerKey } from "../../lib/owner";
import { OddsPanel } from "../positions/PositionGlance";
import { SentenceText } from "./chart-kit";
import { PreTradeOwner } from "./PreTradeOwner";
import { useSignOutOn401 } from "./useSignOutOn401";

const AN_HOUR = 60 * 60_000;
const BASIS_LABEL: Record<Basis, string> = { mid: "at mid prices", natural: "at the natural price" };
const move = (v: number) => `±${(v * 100).toFixed(2)}%`;

/** What the page knows that the builder's chain doesn't. */
export interface PreTradeContext {
  symbol: string;
  /** The price the chain is quoted against. */
  spot: number | null;
  /** When the chain was quoted: the sessions left run from here. */
  quotedAt: string;
  /** The stock's report; null for a fund, whose events are the macro calendar's. */
  earnings: EarningsBlock | null;
}

export type Scheduled =
  | { kind: "report"; earnings: EarningsBlock }
  | { kind: "macro"; moves: MacroMoves | null; failed: boolean };

interface BodyProps {
  symbol: string;
  expiry: string;
  /** The strategy at its prices; null when a leg has no price on either basis. */
  analysis: Analysis | null;
  basis: Basis;
  spot: number | null;
  sessions: number;
  /** Five years of closes, oldest first; null until read, or when they couldn't be (``pricesFailed``). */
  closes: readonly number[] | null;
  pricesFailed: boolean;
  scheduled: Scheduled;
  /** The owner's side, under the rest, when there's an owner key. */
  owner?: ReactNode;
}

/** Why there's no past-moves figure. */
function historyGap(closes: readonly number[] | null, failed: boolean, spot: number | null, sessions: number): string {
  if (closes === null) return failed ? "the price history couldn't be read" : "reading five years of closes…";
  if (spot === null) return "needs the stock's price";
  if (sessions < 1) return "no session left before this expiry";
  return "too little price history to count";
}

export function PreTradeBody({ symbol, expiry, analysis, basis, spot, sessions, closes, pricesFailed, scheduled, owner }: BodyProps) {
  const history = analysis && spot !== null && closes !== null ? pastMovesFor(analysis.priced, closes, sessions, spot) : null;
  const sentence = history ? historySentence(symbol, history, sessions) : null;
  return (
    <section data-testid="pretrade" aria-label="Before you trade" className="mt-5 border-t border-strata-border pt-4">
      <h3 className="text-label text-strata-muted">Before you trade</h3>
      <div className="mt-3 grid gap-5 md:grid-cols-2">
        {analysis ? (
          <div>
            <OddsPanel
              expiryLabel={`${dateLabel(expiry)}, ${BASIS_LABEL[basis]}`}
              market={analysis.pop}
              history={history}
              spread={false}
              missing={{ market: "no smile at this expiry", history: historyGap(closes, pricesFailed, spot, sessions) }}
            />
            {sentence && (
              <p data-testid="pretrade-history" className="mt-2 text-caption text-strata-dim">
                <SentenceText sentence={sentence} />
              </p>
            )}
          </div>
        ) : (
          // What's scheduled needs no price; the odds do.
          <p data-testid="pretrade-unpriced" className="text-caption text-strata-dim">
            No chance of profit here: the strategy has no price at mid or at the natural price.
          </p>
        )}
        <div>
          <p className="text-label text-strata-muted">Before {dateLabel(expiry)}</p>
          {scheduled.kind === "report" ? (
            <p data-testid="pretrade-report" className="mt-1.5 text-sm leading-relaxed text-strata-fg">
              <SentenceText sentence={reportSentence(symbol, scheduled.earnings, expiry)} />
            </p>
          ) : (
            <MacroBeforeExpiry moves={scheduled.moves} failed={scheduled.failed} expiry={expiry} />
          )}
        </div>
      </div>
      {owner}
    </section>
  );
}

function MacroBeforeExpiry({ moves, failed, expiry }: { moves: MacroMoves | null; failed: boolean; expiry: string }) {
  const note = "mt-1.5 text-caption text-strata-dim";
  if (moves === null) {
    return (
      <p data-testid="pretrade-macro-note" className={note}>
        {failed ? "The macro events couldn't be read; the Macro events panel says why." : "Reading CPI, the jobs report and the Fed's days…"}
      </p>
    );
  }
  const before = macroBefore(moves, expiry);
  const said = macroNote(before);
  return (
    <>
      {before.events.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {before.events.map((event) => (
            <li key={event.day} data-testid="pretrade-event" className="grid grid-cols-[minmax(0,1fr)_auto_7.5rem] items-baseline gap-3 text-caption">
              <span className="text-strata-fg">{event.label}</span>
              <span className="text-strata-dim">{weekdayLabel(event.day)}</span>
              {event.implied_move === null ? (
                <span className="text-right text-strata-dim">no move priced</span>
              ) : (
                <span className="text-right font-mono text-strata-hi">{move(event.implied_move)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {moves.unavailable && before.events.length > 0 && (
        <p data-testid="pretrade-macro-unavailable" className={note}>
          No move is priced: {moves.unavailable.replace(/\.$/, "")}.
        </p>
      )}
      {said && (
        <p data-testid="pretrade-macro-note" className={note}>
          <SentenceText sentence={said} />
        </p>
      )}
      {before.events.length > 0 && <p className="mt-1.5 text-caption text-strata-muted">Each figure is the move the options price over that day&apos;s session.</p>}
    </>
  );
}

/** The check, reading what it needs beyond the chain. */
export function PreTradeCheck({ context, expiry, analysis, basis }: { context: PreTradeContext; expiry: string; analysis: Analysis | null; basis: Basis }) {
  const { symbol, spot, quotedAt, earnings } = context;
  const prices = useQuery({
    queryKey: ["prices", symbol, "5Y"],
    queryFn: () => fetchMarketPrices(symbol, "5Y"),
    staleTime: AN_HOUR,
    retry: false,
  });
  const macro = useMacroMoves(symbol, true, earnings === null);
  useSignOutOn401(prices.error);
  const ownerKey = useOwnerKey();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!ownerKey) queryClient.removeQueries({ queryKey: ["owner-trades"] }); // the owner's trades go with the key
  }, [ownerKey, queryClient]);
  const closes = prices.data ? prices.data.prices.map((p) => p.close) : null;
  const scheduled: Scheduled =
    earnings !== null ? { kind: "report", earnings } : { kind: "macro", moves: macro.data ?? null, failed: macro.isError };
  return (
    <PreTradeBody
      symbol={symbol}
      expiry={expiry}
      analysis={analysis}
      basis={basis}
      spot={spot}
      sessions={sessionsUntil(expiry, new Date(quotedAt), [])}
      closes={closes}
      pricesFailed={prices.isError}
      scheduled={scheduled}
      owner={
        !ownerKey ? null : analysis ? (
          <PreTradeOwner ownerKey={ownerKey} symbol={symbol} analysis={analysis} />
        ) : (
          // No trades read for a strategy with no price: its fees and structure need one.
          <p data-testid="pretrade-owner-unpriced" className="mt-4 text-caption text-strata-dim">
            Your fees and record need a strategy with a price.
          </p>
        )
      }
    />
  );
}
