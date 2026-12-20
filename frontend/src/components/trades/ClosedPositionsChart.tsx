/**
 * ClosedPositionsChart — every position closed in full, oldest close first:
 * its realized P&L as a bar from the zero line (gains up, losses down), and
 * a line running the total through them, labelled where it ends. One slot a
 * position, so a busy week isn't squeezed; the axis marks where each month
 * starts. Hover a slot for the position, its figures to the cent and the
 * total so far. Positions only partly closed, or closed without a computed
 * P&L, aren't drawn, and the chart says so. Drawn at the measured width.
 */
import { useState } from "react";

import { monthLabel } from "../../lib/journal-text";
import { compactUsd, dateLabel } from "../../lib/options-text";
import type { JournalPosition } from "../../lib/owner-schemas";
import { signedUsd } from "../../lib/positions-text";
import { useMeasuredWidth } from "../../lib/use-measured-width";
import { niceTicks } from "../MultiLine";
import {
  AXIS_TEXT,
  CHAR_W,
  GAIN,
  GRID,
  INK,
  LABEL_STYLE,
  LOSS,
  SURFACE,
  TOTAL,
  ZERO_LINE,
  barPath,
  plainCents,
  signedCents,
} from "./chart-kit";

interface Props {
  positions: JournalPosition[];
  /** Fallback width before measurement (and in tests). */
  width?: number;
  height?: number;
}

const DEFAULT_WIDTH = 720;
const DEFAULT_HEIGHT = 190;
const PAD_TOP = 12;
const PAD_BOTTOM = 22;
const GAP = 2; // surface gap between bars
const MAX_BAR = 24;

const closeKey = (p: JournalPosition) => p.closed_at ?? p.closed_on ?? "";

/** Positions closed in full with a computed P&L, oldest close first. */
export function closedInFull(positions: JournalPosition[]): JournalPosition[] {
  return positions
    .filter((p) => p.status === "closed" && p.realized !== null)
    .sort((a, b) => closeKey(a).localeCompare(closeKey(b)) || (a.opened_at ?? "").localeCompare(b.opened_at ?? ""));
}

/** "Not drawn: 1 partly closed position (…) and 2 closed without a computed P&L." */
function leftOut(positions: JournalPosition[]): string | null {
  const partly = positions.filter((p) => p.status === "partly_closed" && p.realized !== null).length;
  const unpriced = positions.filter((p) => p.status !== "open" && p.realized === null).length;
  const parts: string[] = [];
  if (partly > 0) {
    const one = partly === 1;
    parts.push(`${partly} partly closed position${one ? "" : "s"} (${one ? "its closed part is" : "their closed parts are"} in the Realized tile)`);
  }
  if (unpriced > 0) {
    parts.push(`${unpriced}${parts.length > 0 ? "" : ` position${unpriced === 1 ? "" : "s"}`} closed without a computed P&L`);
  }
  return parts.length === 0 ? null : `Not drawn: ${parts.join(" and ")}.`;
}

const day = (p: JournalPosition) => p.closed_on ?? closeKey(p).slice(0, 10);

export function ClosedPositionsChart({ positions, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT }: Props) {
  const [measureRef, measured] = useMeasuredWidth();
  const [hover, setHover] = useState<number | null>(null);
  const closed = closedInFull(positions);
  if (closed.length === 0) return null;

  const values = closed.map((p) => p.realized ?? 0);
  const totals: number[] = [];
  values.reduce((sum, v) => {
    totals.push(sum + v);
    return sum + v;
  }, 0);
  const final = totals[totals.length - 1];
  const finalLabel = signedUsd(final);

  const ticks = niceTicks(Math.min(0, ...values, ...totals), Math.max(0, ...values, ...totals));
  const yLo = ticks[0];
  const yHi = ticks[ticks.length - 1];
  const tickLabels = ticks.map((t) => (t === 0 ? "$0" : compactUsd(t)));

  const W = measured ?? width;
  const padLeft = 10 + Math.max(...tickLabels.map((t) => t.length)) * CHAR_W;
  const padRight = 14 + finalLabel.length * CHAR_W; // room for the total's label
  const innerW = Math.max(1, W - padLeft - padRight);
  const plotBottom = height - PAD_BOTTOM;
  const slot = innerW / closed.length;
  const barW = Math.max(1, Math.min(MAX_BAR, slot - GAP));
  const xAt = (i: number) => padLeft + (i + 0.5) * slot;
  const yOf = (v: number) => PAD_TOP + (1 - (v - yLo) / (yHi - yLo || 1)) * (plotBottom - PAD_TOP);
  const zero = yOf(0);
  const line = totals.map((t, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yOf(t).toFixed(1)}`).join(" ");

  // A month's name where its first position sits, when there's room for it.
  const months: { i: number; label: string }[] = [];
  const labelW = 8 * CHAR_W + 8;
  closed.forEach((p, i) => {
    const month = day(p).slice(0, 7);
    if (i > 0 && month === day(closed[i - 1]).slice(0, 7)) return;
    const last = months[months.length - 1];
    if (last && xAt(i) - xAt(last.i) < labelW) return; // too close to the last name
    months.push({ i, label: monthLabel(month) });
  });

  const first = dateLabel(day(closed[0]), true);
  const lastDay = dateLabel(day(closed[closed.length - 1]), true);
  const hovered = hover === null ? null : closed[hover];
  const tip =
    hover === null || hovered === null
      ? null
      : {
          name: `${hovered.underlying} ${hovered.structure}`,
          closed: `closed ${dateLabel(day(hovered), true)}`,
          realized: signedCents(values[hover]),
          fees: `fees ${plainCents(hovered.fees)}`,
          total: `running total ${signedCents(totals[hover])}`,
        };
  // Beside the slot, on whichever side has room, and never past the chart's
  // edges: its width estimated from its longest line (11 px mono, padding).
  let tipLeft = 0;
  if (tip && hover !== null) {
    const lines = [tip.name, tip.closed, `${tip.realized} realized · ${tip.fees}`, tip.total];
    const tipW = Math.max(...lines.map((l) => l.length)) * CHAR_W + 24;
    const x = xAt(hover);
    const side = x + 10 + tipW <= W ? x + 10 : x - 10 - tipW;
    tipLeft = Math.max(0, Math.min(side, W - tipW));
  }
  const note = leftOut(positions);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-strata-dim">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-1.5 rounded-sm" style={{ background: GAIN }} />
          <span className="inline-block h-2.5 w-1.5 rounded-sm" style={{ background: LOSS }} />
          Each position, gain or loss
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: TOTAL }} />
          Running total
        </span>
      </div>
      <div className="relative" ref={measureRef}>
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${W} ${height}`}
          role="img"
          aria-label={`Realized P&L of ${closed.length} position${closed.length === 1 ? "" : "s"} closed in full, ${first} to ${lastDay}, oldest first, and the running total, ending at ${finalLabel}`}
          className="block"
        >
          {ticks.map((t, i) => (
            <g key={t}>
              {t !== 0 && <line x1={padLeft} x2={W - padRight} y1={yOf(t)} y2={yOf(t)} stroke={GRID} strokeWidth={1} />}
              <text x={padLeft - 6} y={yOf(t) + 3.5} textAnchor="end" fill={AXIS_TEXT} style={LABEL_STYLE}>
                {tickLabels[i]}
              </text>
            </g>
          ))}
          {closed.map((p, i) => (
            <path
              key={p.id}
              data-testid="closed-bar"
              data-id={p.id}
              data-sign={values[i] >= 0 ? "gain" : "loss"}
              d={barPath(xAt(i) - barW / 2, barW, zero, yOf(values[i]))}
              fill={values[i] >= 0 ? GAIN : LOSS}
              opacity={hover === null || hover === i ? 1 : 0.45}
            />
          ))}
          <line data-testid="closed-zero-line" x1={padLeft} x2={W - padRight} y1={zero} y2={zero} stroke={ZERO_LINE} strokeWidth={1} />
          <path data-testid="running-total" d={line} fill="none" stroke={TOTAL} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={xAt(closed.length - 1)} cy={yOf(final)} r={4} fill={TOTAL} stroke={SURFACE} strokeWidth={2} />
          {hover !== null && hover !== closed.length - 1 && (
            <circle cx={xAt(hover)} cy={yOf(totals[hover])} r={4} fill={TOTAL} stroke={SURFACE} strokeWidth={2} />
          )}
          <text
            data-testid="running-total-label"
            x={xAt(closed.length - 1) + 9}
            y={yOf(final) + 3.5}
            fill={INK}
            style={{ ...LABEL_STYLE, fontWeight: 600 }}
          >
            {finalLabel}
          </text>
          {months.map((m) => {
            // A tick where the month's first position starts, its name after it (kept inside the chart).
            const edge = xAt(m.i) - slot / 2;
            const x = Math.min(edge, W - m.label.length * CHAR_W - 2);
            return (
              <g key={m.i}>
                <line x1={edge} x2={edge} y1={plotBottom} y2={plotBottom + 4} stroke={ZERO_LINE} strokeWidth={1} />
                <text data-testid="closed-month" x={x} y={height - 6} textAnchor="start" fill={AXIS_TEXT} style={LABEL_STYLE}>
                  {m.label}
                </text>
              </g>
            );
          })}
          {closed.map((p, i) => (
            <rect
              key={p.id}
              data-testid="closed-hit"
              x={xAt(i) - slot / 2}
              y={PAD_TOP}
              width={slot}
              height={plotBottom - PAD_TOP}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>
        {tip && (
          <div
            data-testid="closed-tooltip"
            className="pointer-events-none absolute top-0 z-10 rounded-md border border-strata-border bg-strata-raise px-2.5 py-1.5 font-mono text-[11px] text-strata-fg shadow-sm"
            style={{ left: `${(tipLeft / W) * 100}%` }}
          >
            <div className="whitespace-nowrap text-strata-hi">{tip.name}</div>
            <div className="mb-0.5 whitespace-nowrap text-strata-dim">{tip.closed}</div>
            <div className="tabular whitespace-nowrap">
              <span className="text-strata-hi">{tip.realized}</span> realized · {tip.fees}
            </div>
            <div className="tabular whitespace-nowrap text-strata-dim">{tip.total}</div>
          </div>
        )}
      </div>
      {note && (
        <p data-testid="closed-left-out" className="mt-2 text-xs text-strata-dim">
          {note}
        </p>
      )}
    </div>
  );
}
