/**
 * The pieces a position card is read by at a glance: its legs as chips,
 * badges for the expiry, a report before it and the quotes' age, the chance
 * of profit as two bars (what option prices imply, what past moves did), and
 * the exposure as four figures. Words are short labels; the sentences live
 * in the card's details.
 */
import type { ReactNode } from "react";

import { signedUsd } from "../../lib/positions-text";

const SIGN_CLASS = (v: number | null) => (v === null || Math.round(v) === 0 ? "text-strata-hi" : v > 0 ? "text-strata-pos" : "text-strata-neg");

export function Chip({ children }: { children: ReactNode }) {
  return (
    <span data-testid="position-chip" className="rounded border border-strata-border px-1.5 py-0.5 font-mono text-[11px] text-strata-fg">
      {children}
    </span>
  );
}

const BADGE_TONE = {
  plain: "border-strata-border text-strata-dim",
  attention: "border-strata-cashflow/60 text-strata-cashflow",
  warn: "border-strata-neg/60 text-strata-neg",
} as const;

export function Badge({ tone = "plain", testId, children }: { tone?: keyof typeof BADGE_TONE; testId?: string; children: ReactNode }) {
  return (
    <span data-testid={testId} className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${BADGE_TONE[tone]}`}>
      {children}
    </span>
  );
}

/** The card's headline: the P&L since opened, and what it's worth. */
export function PnlFigure({ pnl, value }: { pnl: number | null; value: string | null }) {
  return (
    <div className="shrink-0 text-right">
      <p data-testid="position-pnl" className={`text-2xl font-semibold leading-tight ${SIGN_CLASS(pnl)}`}>
        {pnl === null ? "—" : signedUsd(pnl)}
      </p>
      <p className="font-mono text-[11px] text-strata-dim">
        since opened
        {value && (
          <>
            <span className="hidden sm:inline"> · </span>
            <span className="block sm:inline">worth {value}</span>
          </>
        )}
      </p>
    </div>
  );
}

/** A share from 0 to 1 as a labelled bar; null shows a dash and why. */
function OddsBar({ label, share, missing, testId }: { label: string; share: number | null; missing: string; testId: string }) {
  const shown = share === null ? null : Math.round(share * 100);
  return (
    <div data-testid={testId}>
      <div className="flex items-baseline justify-between font-mono text-[11px]">
        <span className="text-strata-dim">{label}</span>
        <span className="text-sm text-strata-hi">{shown === null ? "—" : `${shown}%`}</span>
      </div>
      {shown === null ? (
        <p className="font-mono text-[10px] text-strata-dim">{missing}</p>
      ) : (
        <div role="img" aria-label={`${label}: ${shown}%`} className="mt-1 h-2 rounded-full bg-strata-raise">
          <div className="h-full rounded-full bg-strata-highlight" style={{ width: `${Math.max(shown, 1)}%` }} />
        </div>
      )}
    </div>
  );
}

export function OddsPanel({
  expiryLabel,
  market,
  history,
  spread,
}: {
  expiryLabel: string;
  market: number | null;
  history: { share: number; years: number } | null;
  spread: boolean;
}) {
  const years = history ? Math.max(1, Math.round(history.years)) : null;
  return (
    <div data-testid="position-odds" className="space-y-2.5">
      <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">Chance of profit at {expiryLabel}</p>
      <OddsBar
        label="Option prices imply"
        share={spread ? null : market}
        missing={spread ? "no single figure for a spread across expiries" : "needs the expiry's option chain"}
        testId="position-odds-market"
      />
      <OddsBar
        label={years ? `Past ${years} year${years === 1 ? "" : "s"} of moves` : "Past moves"}
        share={history?.share ?? null}
        missing="needs the stock's price history"
        testId="position-odds-history"
      />
    </div>
  );
}

/** Each Greek as what it does to the P&L. */
export function ExposurePanel({
  shares,
  perPercent,
  perDay,
  perPoint,
}: {
  shares: number | null;
  perPercent: number | null;
  perDay: number | null;
  perPoint: number | null;
}) {
  const rows: { label: string; value: string; tone: number | null }[] = [
    { label: "Per 1% rise", value: perPercent === null ? "—" : signedUsd(perPercent), tone: perPercent },
    { label: "Per day", value: perDay === null ? "—" : signedUsd(perDay), tone: perDay },
    { label: "Per IV point", value: perPoint === null ? "—" : signedUsd(perPoint), tone: perPoint },
  ];
  const rounded = shares === null ? null : Math.round(shares);
  return (
    <div data-testid="position-exposure">
      <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">
        Exposure{rounded === null ? "" : ` · moves like ${rounded < 0 ? "−" : ""}${Math.abs(rounded).toLocaleString("en-US")} shares`}
      </p>
      <dl className="mt-1.5 grid grid-cols-3 gap-2">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="font-mono text-[10px] text-strata-dim">{r.label}</dt>
            <dd className={`font-mono text-sm ${SIGN_CLASS(r.tone)}`}>{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The what-if's P&L as a figure, with what moved. */
export function WhatIfFigure({ pnl, caption }: { pnl: number | null; caption: string }) {
  return (
    <div data-testid="position-whatif-pnl" className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">What-if P&amp;L</span>
      <span className={`text-lg font-semibold ${SIGN_CLASS(pnl)}`}>{pnl === null ? "—" : signedUsd(pnl)}</span>
      <span className="font-mono text-[11px] text-strata-dim">{caption}</span>
    </div>
  );
}
