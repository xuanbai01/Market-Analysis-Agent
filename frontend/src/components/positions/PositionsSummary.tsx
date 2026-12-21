/**
 * The positions page's headline: five tiles (what it's all worth, the P&L
 * since opened, and the exposure per 1% rise, per day and per IV point),
 * then, with two holdings or more, a row each: the P&L as a bar from a
 * middle line and the days to its first expiry, linking down to its card.
 * Everything comes from the positions read alone, so it draws at once.
 */
import { dateLabel } from "../../lib/options-text";
import type { OwnerPositions, PositionGroup } from "../../lib/owner-schemas";
import { type Total, daysLeft, daysLeftLabel, pnlGap, portfolioTotals } from "../../lib/positions-glance";
import { costBasis, firstExpiry, markValue } from "../../lib/positions-math";
import { signedUsd, usd } from "../../lib/positions-text";

const SIGN_CLASS = (v: number | null) => (v === null || Math.round(v) === 0 ? "text-strata-hi" : v > 0 ? "text-strata-pos" : "text-strata-neg");

/** On a phone the two headline tiles share a row and the three Greeks the next. */
const SPAN = { headline: "col-span-3 lg:col-span-1", greek: "col-span-2 lg:col-span-1" } as const;

function Tile({ testId, label, total, format, sub, span, signed = true }: {
  testId: string; label: string; total: Total; format: (v: number) => string; sub: string; span: keyof typeof SPAN; signed?: boolean;
}) {
  return (
    <div data-testid={testId} className={`${SPAN[span]} min-w-0 rounded-md border border-strata-border bg-strata-surface p-3 sm:p-4`}>
      <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">{label}</p>
      <p data-testid="summary-value" className={`mt-1 text-xl font-semibold leading-tight sm:text-2xl ${signed ? SIGN_CLASS(total.value) : "text-strata-hi"}`}>
        {total.value === null ? "—" : format(total.value)}
      </p>
      <p className="mt-1.5 font-mono text-[11px] text-strata-dim">
        {sub}
        {total.without.length > 0 && <span className="text-strata-neg"> · without {total.without.join(", ")}</span>}
      </p>
    </div>
  );
}

function pnlOf(group: PositionGroup): number | null {
  const value = markValue(group);
  const cost = costBasis(group);
  return value === null || cost === null ? null : value - cost;
}

/** One holding: its P&L as a bar out from the middle line, scaled to the largest. */
function Row({ group, pnl, scale, valuedAt }: { group: PositionGroup; pnl: number | null; scale: number; valuedAt: Date }) {
  const expiry = firstExpiry(group);
  const days = expiry ? daysLeft(expiry, valuedAt, group.legs) : null;
  const gap = pnl === null ? pnlGap(group) : null;
  const share = pnl === null || scale === 0 ? 0 : Math.abs(pnl) / scale;
  return (
    <li data-testid="positions-overview-row" className="grid grid-cols-[4.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 py-1.5 sm:grid-cols-[5rem_minmax(0,1fr)_6rem_10.5rem]">
      <a href={`#position-${group.underlying}`} className="font-mono text-sm text-strata-hi hover:text-strata-highlight hover:underline">
        {group.underlying}
      </a>
      {pnl === null ? (
        // No bar to draw: the reason sits in the bar's place, in the row's own flow.
        <p role="img" aria-label={`${group.underlying}: no P&L (${gap ?? "unknown"})`} className="text-center font-mono text-[10px] text-strata-dim">
          {gap ?? "no P&L"}
        </p>
      ) : (
        <div role="img" aria-label={`${group.underlying}: ${signedUsd(pnl)} since opened`} className="relative h-2.5">
          <div className="absolute inset-y-[-3px] left-1/2 w-px bg-strata-border" />
          {share > 0 && (
            <div
              className={`absolute inset-y-0 ${pnl >= 0 ? "left-1/2 rounded-r-full bg-strata-pos" : "right-1/2 rounded-l-full bg-strata-neg"}`}
              style={{ width: `${Math.max(share * 50, 1)}%` }}
            />
          )}
        </div>
      )}
      <span className={`text-right font-mono text-sm ${SIGN_CLASS(pnl)}`}>{pnl === null ? "—" : signedUsd(pnl)}</span>
      <span className="hidden text-right font-mono text-[11px] text-strata-dim sm:block">
        {expiry && days !== null ? `${dateLabel(expiry)} · ${daysLeftLabel(days)}` : "shares"}
      </span>
    </li>
  );
}

export function PositionsSummary({ positions, valuedAt }: { positions: OwnerPositions; valuedAt: Date }) {
  const t = portfolioTotals(positions.groups);
  const rows = positions.groups.map((group) => ({ group, pnl: pnlOf(group) }));
  const scale = Math.max(0, ...rows.map((r) => Math.abs(r.pnl ?? 0)));
  return (
    <section aria-label="All positions" className="mb-6">
      <div className="grid grid-cols-6 gap-2 sm:gap-3 lg:grid-cols-5" data-testid="positions-totals">
        <Tile testId="positions-total-value" span="headline" label="Worth" total={t.value} format={usd} sub="at the marks" signed={false} />
        <Tile testId="positions-total-pnl" span="headline" label="Open P&L" total={t.pnl} format={signedUsd} sub="since opened" />
        <Tile testId="positions-total-delta" span="greek" label="Per 1% rise" total={t.delta} format={signedUsd} sub="delta" />
        <Tile testId="positions-total-theta" span="greek" label="Per day" total={t.theta} format={signedUsd} sub="theta" />
        <Tile testId="positions-total-vega" span="greek" label="Per IV point" total={t.vega} format={signedUsd} sub="vega" />
      </div>
      {rows.length > 1 && (
        <div className="mt-3 rounded-md border border-strata-border bg-strata-surface px-4 py-2">
          <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">Each position · P&amp;L since opened</p>
          <ul data-testid="positions-overview" className="mt-1">
            {rows.map(({ group, pnl }) => (
              <Row key={group.underlying} group={group} pnl={pnl} scale={scale} valuedAt={valuedAt} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
