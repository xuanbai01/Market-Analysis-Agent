/**
 * JournalSummary — the journal's headline figures as four tiles, read at a
 * glance: what was realized, how often a position closed at a profit (a bar
 * split by count), what went to fees (a bar of what the positions made
 * before fees, split into kept and fees), and how long positions were held.
 * The figures are the server's totals; the words come from journal-text.
 */
import type { ReactNode } from "react";

import { lossSplit, nothingClosed, summaryTiles } from "../../lib/journal-text";
import type { TradeJournal } from "../../lib/owner-schemas";
import { GAIN, LOSS, NEUTRAL } from "./chart-kit";

interface Part {
  key: string;
  value: number;
  color: string;
  name: string;
}

/** One whole split into parts, side by side: a thin bar, 2px gaps, rounded
 * ends; a part at zero draws nothing. Its words are the tile's own line. */
function SplitBar({ parts, label }: { parts: Part[]; label: string }) {
  const whole = parts.reduce((sum, p) => sum + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  if (whole <= 0 || shown.length === 0) return null;
  return (
    <div role="img" aria-label={label} className="mt-2.5 flex h-2 gap-0.5">
      {shown.map((p) => (
        <div
          key={p.key}
          data-testid="split-part"
          data-part={p.key}
          title={p.name}
          className="h-full min-w-[2px] first:rounded-l-full last:rounded-r-full"
          style={{ width: `${(p.value / whole) * 100}%`, background: p.color }}
        />
      ))}
    </div>
  );
}

function Tile({
  testId,
  label,
  value,
  valueClass = "text-strata-hi",
  sub,
  children,
}: {
  testId: string;
  label: string;
  value: string;
  valueClass?: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <div data-testid={testId} className="rounded-md border border-strata-border bg-strata-surface p-4">
      <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">{label}</p>
      <p data-testid="summary-value" className={`mt-1 text-2xl font-semibold leading-tight ${valueClass}`}>
        {value}
      </p>
      {children}
      <p className="mt-1.5 font-mono text-[11px] text-strata-dim">{sub}</p>
    </div>
  );
}

const SIGN_CLASS = { gain: "text-strata-pos", loss: "text-strata-neg", flat: "text-strata-hi" } as const;

export function JournalSummary({ journal, picked }: { journal: TradeJournal; picked: boolean }) {
  const tiles = summaryTiles(journal.totals, lossSplit(journal.positions));
  if (tiles === null) {
    return (
      <p data-testid="journal-summary" className="mb-4 text-sm text-strata-dim">
        {nothingClosed(journal.totals)}
      </p>
    );
  }
  const { realized, winRate, fees, held } = tiles;
  const feeParts: Part[] =
    fees.kept === null
      ? []
      : [
          { key: "kept", value: fees.kept, color: GAIN, name: `${Math.round(fees.kept * 100)}% kept` },
          { key: "fees", value: 1 - fees.kept, color: NEUTRAL, name: `${Math.round((1 - fees.kept) * 100)}% to fees` },
        ];
  return (
    <section data-testid="journal-summary" aria-label="What closed" className="mb-4">
      {/* The underlying filter narrows the table only: say what these cover. */}
      {picked && <p className="mb-1.5 font-mono text-[10px] uppercase tracking-kicker text-strata-muted">All underlyings</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile testId="summary-realized" label="Realized" value={realized.value} valueClass={SIGN_CLASS[realized.sign]} sub={realized.sub} />
        {winRate && (
          <Tile testId="summary-win-rate" label="Win rate" value={winRate.value} sub={winRate.sub}>
            <SplitBar
              label={winRate.sub}
              parts={[
                { key: "won", value: winRate.won, color: GAIN, name: `${winRate.won} at a profit` },
                { key: "lost", value: winRate.lost, color: LOSS, name: `${winRate.lost} at a loss` },
                { key: "even", value: winRate.even, color: NEUTRAL, name: `${winRate.even} even` },
              ]}
            />
          </Tile>
        )}
        <Tile testId="summary-fees" label="Fees" value={fees.value} sub={fees.sub}>
          <SplitBar label={fees.sub} parts={feeParts} />
        </Tile>
        {held && <Tile testId="summary-held" label="Held" value={held.value} sub={held.sub} />}
      </div>
      {tiles.note && (
        <p data-testid="summary-note" className="mt-2 text-xs text-strata-dim">
          {tiles.note}
        </p>
      )}
    </section>
  );
}
