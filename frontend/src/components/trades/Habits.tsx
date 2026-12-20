/**
 * Habits — what the closed positions show about how they were traded, one
 * card each: how long losers were held against winners, what came after a
 * loss against after a win, what winners made and losers gave up as a share
 * of the premium, how positions ended, and what fees took by position size.
 * Each card pairs a sentence (journal-text) with small bars; a card with
 * nothing to show is left out. Positions closed in full, for whatever the
 * underlying filter leaves (lib/journal-habits). Facts, no advice.
 */
import type { ReactNode } from "react";

import { afterResults, exits, feesBySize, holding, premiumShare } from "../../lib/journal-habits";
import { closedInFull } from "../../lib/journal-stats";
import { afterSentence, averageHeld, exitsSentence, feesSentence, holdingSentence, premiumSentences } from "../../lib/journal-text";
import type { JournalPosition } from "../../lib/owner-schemas";
import { signedUsd, usd } from "../../lib/positions-text";
import { GAIN, LOSS, NEUTRAL, TOTAL } from "./chart-kit";

interface Row {
  label: string;
  value: number;
  text: string;
  color: string;
}

/** Bars to one scale, labelled; ``diverging`` draws them from a middle line
 * (right for a positive value, left for a negative one). */
function Bars({ rows, diverging = false }: { rows: Row[]; diverging?: boolean }) {
  const largest = Math.max(...rows.map((r) => Math.abs(r.value)), 0);
  return (
    <div className="mb-2 space-y-1.5 font-mono text-[11px]">
      {rows.map((r) => {
        const share = largest > 0 ? Math.abs(r.value) / largest : 0;
        const positive = r.value >= 0;
        return (
          <div key={r.label} className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-2">
            <span className="text-strata-dim">{r.label}</span>
            <div aria-hidden="true" className="relative h-2">
              {diverging && <div className="absolute inset-y-[-3px] left-1/2 w-px bg-strata-border" />}
              <div
                data-testid="habit-bar"
                data-row={r.label}
                data-sign={positive ? "gain" : "loss"}
                className={`absolute inset-y-0 ${diverging ? (positive ? "rounded-r-full" : "rounded-l-full") : "rounded-r-full"}`}
                style={{
                  width: `${share * (diverging ? 50 : 100)}%`,
                  [diverging && !positive ? "right" : "left"]: diverging ? "50%" : "0",
                  background: r.color,
                }}
              />
            </div>
            <span className="text-right text-strata-hi">{r.text}</span>
          </div>
        );
      })}
    </div>
  );
}

function Card({ testId, title, children }: { testId: string; title: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="rounded-md border border-strata-line bg-strata-canvas/40 p-3">
      <h3 className="mb-2 font-mono text-[10px] uppercase tracking-kicker text-strata-muted">{title}</h3>
      {children}
    </div>
  );
}

const Words = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-snug text-strata-fg">{children}</p>;

const percentText = (share: number) => `${share >= 0 ? "+" : "−"}${Math.round(Math.abs(share) * 100)}%`;
const ENDING_LABEL = { closed: "Closed early", expired: "Expired", assigned: "Assigned", exercised: "Exercised", mixed: "Closed in parts" } as const;

export function Habits({ positions }: { positions: JournalPosition[] }) {
  if (closedInFull(positions).length === 0) return null;
  const held = holding(positions);
  const after = afterResults(positions);
  const shares = premiumShare(positions);
  const premium = premiumSentences(shares);
  const endings = exits(positions);
  const bands = feesBySize(positions);
  const fees = feesSentence(bands);

  const heldRows: Row[] = [];
  if (held.winDays !== null) heldRows.push({ label: "Winners", value: held.winDays, text: averageHeld(held.winDays), color: GAIN });
  if (held.lossDays !== null) heldRows.push({ label: "Losers", value: held.lossDays, text: averageHeld(held.lossDays), color: LOSS });

  const afterRows: Row[] = [];
  if (after.afterLoss?.averageSize != null && after.afterWin?.averageSize != null) {
    afterRows.push({ label: "After a win", value: after.afterWin.averageSize, text: usd(after.afterWin.averageSize), color: GAIN });
    afterRows.push({ label: "After a loss", value: after.afterLoss.averageSize, text: usd(after.afterLoss.averageSize), color: LOSS });
  }

  const premiumRows: Row[] = [];
  for (const [kind, s] of [["Debit", shares.debit], ["Credit", shares.credit]] as const) {
    if (s?.winners != null) premiumRows.push({ label: `${kind}, won`, value: s.winners, text: percentText(s.winners), color: GAIN });
    if (s?.losers != null) premiumRows.push({ label: `${kind}, lost`, value: s.losers, text: percentText(s.losers), color: LOSS });
  }

  return (
    <section data-testid="habits" aria-label="Habits" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-4">
      <h2 className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">Habits</h2>
      <p className="mb-3 font-mono text-[11px] text-strata-dim">How the positions closed in full were traded</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Card testId="habit-holding" title="Holding">
          {heldRows.length > 0 && <Bars rows={heldRows} />}
          <Words>{holdingSentence(held)}</Words>
        </Card>
        <Card testId="habit-after" title="After a loss">
          {afterRows.length > 0 && <Bars rows={afterRows} />}
          <Words>{afterSentence(after)}</Words>
        </Card>
        {premium.length > 0 && (
          <Card testId="habit-premium" title="Share of the premium">
            <Bars rows={premiumRows} diverging />
            <div className="space-y-1">
              {premium.map((sentence) => (
                <Words key={sentence}>{sentence}</Words>
              ))}
            </div>
          </Card>
        )}
        <Card testId="habit-exits" title="How positions ended">
          <Bars
            rows={endings.map((e) => ({ label: ENDING_LABEL[e.ending], value: e.count, text: `${e.count} · ${signedUsd(e.total)}`, color: NEUTRAL }))}
          />
          <Words>{exitsSentence(endings)}</Words>
        </Card>
        {fees !== null && (
          <Card testId="habit-fees" title="Fees by size">
            <Bars rows={bands.map((b) => ({ label: b.band, value: b.feeShare, text: `${(b.feeShare * 100).toFixed(1)}%`, color: TOTAL }))} />
            <Words>{fees}</Words>
          </Card>
        )}
      </div>
    </section>
  );
}
