/**
 * TermStructureChart — at-the-money IV by days to expiry (square-root
 * scale), with 20-session realized volatility as a reference line on the
 * same axis. Expiries that include the next report are hollow. For SPY and
 * QQQ, Cboe's constant-maturity indexes (VIX9D … VIX6M, VXN) sit beside the
 * expiries as diamonds on a dashed line (ADR 0008, amended 2026-12-23).
 */
import { useState } from "react";

import type { ExpirySummary } from "../../lib/options-schemas";
import { niceTicks } from "../MultiLine";
import { AxisText, COLOR, FONT, PAD, Tooltip, YGrid, linear, pct, shortDate, sqrtDays, useChartWidth, dayTicks, hitBands } from "./chart-kit";
import { drawsTerm } from "./draws";
import type { VolCurve } from "../../lib/macro-text";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const HEIGHT = 240;
// Room right of the last expiry: for "realized 57.0%" at 12 px mono when the
// realized line is drawn (its label sits there, clear of the curve), else a margin.
const RV_LABEL_W = 110;
const RIGHT_ROOM = 60;

export function TermStructureChart({ expiries, rv20, reference = null }: { expiries: ExpirySummary[]; rv20: number | null; reference?: VolCurve | null }) {
  const [ref, W] = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (!drawsTerm(expiries)) return null;
  const points = [...expiries].sort((a, b) => a.days - b.days);

  const refs = (reference?.points ?? []).filter((r) => r.days <= points[points.length - 1].days);
  const maxDays = points[points.length - 1].days;
  const dataRight = W - PAD.right - (rv20 === null ? RIGHT_ROOM : RV_LABEL_W);
  const x = sqrtDays(maxDays, PAD.left, dataRight);
  const values = [...points.map((p) => p.atm_iv), ...(rv20 === null ? [] : [rv20]), ...refs.map((r) => r.iv)];
  const ticks = niceTicks(Math.min(...values) * 0.9, Math.max(...values) * 1.05);
  const y = linear(ticks[0], ticks[ticks.length - 1], HEIGHT - PAD.bottom, PAD.top);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.days)},${y(p.atm_iv)}`).join(" ");
  const shown = hover === null ? null : points[hover];
  const hasEarnings = points.some((p) => p.includes_earnings);

  return (
    <div ref={ref} className={`relative w-full overflow-x-auto ${SCROLL_FOCUS}`} data-testid="options-term" {...scrollRegion("Term structure")}>
      <svg
        width={W}
        height={HEIGHT}
        viewBox={`0 0 ${W} ${HEIGHT}`}
        role="img"
        aria-label={`At-the-money IV by expiry, from ${pct(points[0].atm_iv)} at ${Math.round(points[0].days)} days to ${pct(points[points.length - 1].atm_iv)} at ${Math.round(maxDays)} days.`}
        onMouseLeave={() => setHover(null)}
      >
        <YGrid ticks={ticks} y={y} x0={PAD.left} x1={dataRight} format={(v) => pct(v, 0)} />
        {dayTicks(maxDays).map((d) => (
          <AxisText key={d} x={x(d)} y={HEIGHT - 8} anchor="middle">
            {`${d}d`}
          </AxisText>
        ))}
        {rv20 !== null && (
          <g data-testid="options-term-rv">
            <line x1={PAD.left} x2={dataRight} y1={y(rv20)} y2={y(rv20)} stroke={COLOR.axis} strokeDasharray="4 3" />
            <text x={dataRight + 4} y={y(rv20) + 4} fontSize={12} fill={COLOR.ink} fontFamily={FONT}>
              {`realized ${pct(rv20)}`}
            </text>
          </g>
        )}
        {refs.length > 1 && (
          <path
            d={refs.map((r, i) => `${i ? "L" : "M"}${x(r.days)},${y(r.iv)}`).join(" ")}
            fill="none"
            stroke={COLOR.axis}
            strokeDasharray="2 3"
          />
        )}
        {refs.map((r) => (
          <g key={r.label} data-testid="options-term-reference">
            <title>{`${r.label} ${pct(r.iv)}`}</title>
            <rect x={x(r.days) - 4} y={y(r.iv) - 4} width={8} height={8} transform={`rotate(45 ${x(r.days)} ${y(r.iv)})`} fill={COLOR.surface} stroke={COLOR.axis} strokeWidth={1.5} />
          </g>
        ))}
        <path d={line} fill="none" stroke={COLOR.band} strokeWidth={2} />
        {points.map((p, i) => (
          <circle
            key={p.expiry}
            data-testid="options-term-dot"
            data-earnings={p.includes_earnings ? "true" : "false"}
            cx={x(p.days)}
            cy={y(p.atm_iv)}
            r={hover === i ? 5 : 4}
            fill={p.includes_earnings ? COLOR.surface : COLOR.band}
            stroke={COLOR.band}
            strokeWidth={2}
          />
        ))}
        {hitBands(points.map((p) => x(p.days)), PAD.left, dataRight).map(({ left, width }, i) => (
          <rect
            key={`hit-${points[i].expiry}`}
            data-testid="options-term-hit"
            x={left}
            y={PAD.top}
            width={width}
            height={HEIGHT - PAD.top - PAD.bottom}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        ))}
      </svg>
      {hasEarnings && (
        <p className="mt-1 text-caption text-strata-muted">Hollow: the expiry includes the next earnings report.</p>
      )}
      {refs.length > 0 && reference && (
        <p className="mt-1 text-caption text-strata-muted">
          Diamonds: Cboe&rsquo;s {refs.length > 1 ? `${refs.slice(0, -1).map((r) => r.label).join(", ")} and ${refs[refs.length - 1].label}` : refs[0].label}, from {reference.tracks} options, each at its constant maturity.
        </p>
      )}
      {shown && hover !== null && (
        <Tooltip testId="options-term-tooltip" left={x(shown.days)} width={W}>
          <p className="text-strata-hi">
            {shortDate(shown.expiry)} · {Math.round(shown.days)} days
          </p>
          <p>IV {pct(shown.atm_iv)}</p>
          {shown.includes_earnings && <p className="text-strata-dim">includes the report</p>}
        </Tooltip>
      )}
    </div>
  );
}
