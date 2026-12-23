/**
 * AmountBars — the lens's metric in dollars: one stacked bar per year, one
 * segment per company (lens colors, fixed order bottom-up), the total on
 * top. Shows scale and concentration that intensity alone hides.
 * Hovering a year lists each company's amount, largest first.
 */
import { useState } from "react";

import { usdBillionsTick } from "../../lib/chart-format";
import { companiesInYear, companyColor, usdBillions } from "../../lib/lens";
import type { LensReport } from "../../lib/schemas";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";
import { useMeasuredWidth } from "../../lib/use-measured-width";
import { niceTicks } from "../MultiLine";

interface Props {
  report: Pick<LensReport, "years" | "companies" | "metric">;
  height?: number;
}

const FALLBACK_WIDTH = 640;
// Below this the scales would crowd; the chart keeps this width and
// scrolls sideways instead. Low enough that a phone's card holds it: at
// 360 a 412 px phone scrolled 36 px and hid the latest year.
const MIN_WIDTH = 260;
const PAD = { top: 18, right: 12, bottom: 26, left: 50 };
const SURFACE = "#0e1116";

export function AmountBars({ report, height = 240 }: Props) {
  const [measureRef, measured] = useMeasuredWidth();
  const [hover, setHover] = useState<number | null>(null);
  const { years, companies, metric } = report;
  if (years.length === 0) return null;

  const totals = years.map((_, i) => companies.reduce((sum, c) => sum + (c.points[i]?.value ?? 0), 0));
  const ticks = niceTicks(0, Math.max(...totals), 4);
  const yMax = ticks[ticks.length - 1] || 1;
  const W = Math.max(MIN_WIDTH, measured ?? FALLBACK_WIDTH);
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const band = innerW / years.length;
  const barW = Math.max(6, band * 0.62);
  const xCenter = (i: number) => PAD.left + band * (i + 0.5);
  const y = (v: number) => PAD.top + (1 - v / yMax) * innerH;
  const showTotals = band >= 38;

  return (
    <div
      ref={measureRef}
      className={`w-full overflow-x-auto ${SCROLL_FOCUS}`}
      data-testid="lens-bars"
      {...scrollRegion(`Total ${metric.short} by year`)}
    >
      <svg
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={`Total ${metric.short} by year, ${usdBillions(totals[0])} in CY${years[0]} to ${usdBillions(totals[totals.length - 1])} in CY${years[years.length - 1]}.`}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="#1f2630" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="#8892a0" fontFamily="JetBrains Mono, monospace">
              {usdBillionsTick(t)}
            </text>
          </g>
        ))}
        {years.map((year, i) => {
          let base = 0;
          return (
            <g key={year}>
              {companies.map((c, index) => {
                const v = c.points[i]?.value ?? 0;
                if (v <= 0) return null;
                const top = y(base + v);
                const h = y(base) - top;
                base += v;
                return (
                  <rect
                    key={c.ticker}
                    data-testid="lens-segment"
                    data-ticker={c.ticker}
                    data-year={year}
                    x={xCenter(i) - barW / 2}
                    y={top}
                    width={barW}
                    height={Math.max(0, h)}
                    fill={companyColor(index)}
                    fillOpacity={hover === null || hover === i ? 1 : 0.45}
                    stroke={SURFACE}
                    strokeWidth={1}
                  />
                );
              })}
              {showTotals && (
                <text
                  data-testid="lens-bar-total"
                  x={xCenter(i)}
                  y={y(totals[i]) - 5}
                  textAnchor="middle"
                  fontSize={12}
                  fill="#8892a0"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {`$${Math.round(totals[i] / 1e9)}B`}
                </text>
              )}
              <text x={xCenter(i)} y={height - 8} textAnchor="middle" fontSize={12} fill="#8892a0" fontFamily="JetBrains Mono, monospace">
                {`'${String(year).slice(2)}`}
              </text>
              <rect
                data-testid="lens-bar-column"
                x={xCenter(i) - band / 2}
                y={PAD.top}
                width={band}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
              />
            </g>
          );
        })}
      </svg>

      {hover !== null && (
        <div
          data-testid="lens-bars-tooltip"
          className="pointer-events-none absolute top-2 z-10 w-44 rounded-md border border-strata-border bg-strata-surface/95 p-2.5 font-mono text-xs shadow-lg"
          style={{ left: Math.min(Math.max(0, xCenter(hover) + barW), W - 184) }}
        >
          <p className="mb-1 flex justify-between text-strata-hi">
            <span>CY{years[hover]}</span>
            <span>{usdBillions(totals[hover])}</span>
          </p>
          <ul className="space-y-0.5">
            {companiesInYear(report, years[hover])
              .filter((r) => r.value !== null)
              .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
              .map((row) => (
                <li key={row.ticker} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-strata-dim">
                    <span className="h-2 w-2 rounded-full" style={{ background: row.color }} aria-hidden="true" />
                    {row.ticker}
                  </span>
                  <span className="text-strata-fg">{usdBillions(row.value ?? 0)}</span>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}
