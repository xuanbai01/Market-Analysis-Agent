/**
 * OpenInterestBars — open interest by strike: calls above the line, puts
 * below, the price marked, and when given, max pain and the walls. The
 * options page draws one expiry with it (OpenInterestChart); the walls page
 * draws a window of expiries added up, over a fixed range around the price
 * so every ticker's price sits in the same place.
 */
import { useState } from "react";

import { niceTicks } from "../MultiLine";
import { AxisText, COLOR, Legend, PAD, Tooltip, linear, markerText, money, useChartWidth } from "./chart-kit";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const HEIGHT = 220;
/** Below this width the markers other than the price lose their labels to the legend. */
const NARROW = 560;

const count = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k` : String(v));

export interface StrikeOpenInterest {
  strike: number;
  call: number;
  put: number;
}

export type Side = "both" | "calls" | "puts";

export interface OpenInterestBarsProps {
  points: readonly StrikeOpenInterest[];
  spot: number | null;
  maxPain?: number | null;
  /** The strike above the price with the most calls, and below it with the most puts. */
  walls?: { call: number | null; put: number | null };
  /** The strike range drawn; the strikes' own when left out. */
  domain?: [number, number];
  side?: Side;
  /** What a screen reader hears for the chart. */
  label: string;
  /** The prefix of the chart's test ids, e.g. "options-oi". */
  testId: string;
}

export function OpenInterestBars({ points: given, spot, maxPain = null, walls, domain, side = "both", label, testId }: OpenInterestBarsProps) {
  const [ref, W] = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  const points = [...given].sort((a, b) => a.strike - b.strike);
  if (points.length === 0) return null;
  const calls = side !== "puts";
  const puts = side !== "calls";

  const strikes = points.map((p) => p.strike);
  const [low, high] = domain ?? [strikes[0], strikes[strikes.length - 1]];
  const x = linear(low, high, PAD.left + 12, W - PAD.right - 12);
  const gaps = strikes.slice(1).map((s, i) => x(s) - x(strikes[i]));
  const barW = Math.max(3, Math.min(18, (gaps.length ? Math.min(...gaps) : 24) * 0.7));
  const most = Math.max(...points.map((p) => Math.max(calls ? p.call : 0, puts ? p.put : 0)), 1);
  const mid = (HEIGHT - PAD.bottom + PAD.top) / 2;
  const h = linear(0, most, 0, mid - PAD.top);
  const xTicks = niceTicks(low, high, 6).filter((t) => t >= low && t <= high);
  const shown = hover === null ? null : points[hover];
  const inRange = (v: number | null): v is number => v !== null && v >= low && v <= high;
  // On a phone four labels crowd the bars: only the price keeps one, and
  // the legend names the other lines with their strikes.
  const narrow = W < NARROW;
  const lines = [
    { key: "price", value: spot, text: "price", color: COLOR.axis, dash: "4 3" },
    { key: "max-pain", value: maxPain, text: "max pain", color: COLOR.neutral, dash: "1 3" },
    { key: "call-wall", value: calls ? (walls?.call ?? null) : null, text: "call wall", color: COLOR.call, dash: "6 3" },
    { key: "put-wall", value: puts ? (walls?.put ?? null) : null, text: "put wall", color: COLOR.put, dash: "6 3" },
  ].filter((m) => m.value !== null);
  // Marker labels stack down from the top, one line each, so none overlap.
  const markers = lines.filter((m) => inRange(m.value));
  // A marker beyond the strikes drawn (a far max pain) is named in the
  // legend rather than left out without a word (#187's review).
  const offChart = lines.filter((m) => !inRange(m.value));
  const labelled = markers.filter((m) => !narrow || m.key === "price").map((m) => m.key);

  return (
    <div ref={ref} className={`relative w-full overflow-x-auto ${SCROLL_FOCUS}`} data-testid={testId} {...scrollRegion("Open interest by strike")}>
      <Legend
        items={[
          ...(calls ? [{ label: "Calls", color: COLOR.call }] : []),
          ...(puts ? [{ label: "Puts", color: COLOR.put }] : []),
          ...(narrow
            ? markers.filter((m) => m.key !== "price").map((m) => ({ label: `${m.text} ${money(m.value as number)}`, color: m.color }))
            : []),
          ...offChart.map((m) => ({ label: `${m.text} ${money(m.value as number)} (off the chart)`, color: m.color })),
        ]}
      />
      <svg width={W} height={HEIGHT} viewBox={`0 0 ${W} ${HEIGHT}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        <line x1={PAD.left} x2={W - PAD.right} y1={mid} y2={mid} stroke={COLOR.grid} />
        {calls && <AxisText x={PAD.left - 8} y={PAD.top + 10}>{count(most)}</AxisText>}
        {puts && <AxisText x={PAD.left - 8} y={HEIGHT - PAD.bottom}>{count(most)}</AxisText>}
        {xTicks.map((t) => (
          <AxisText key={t} x={x(t)} y={HEIGHT - 8} anchor="middle">
            {`$${t}`}
          </AxisText>
        ))}
        {points.map((p, i) => (
          <g key={p.strike} opacity={hover === null || hover === i ? 1 : 0.5}>
            {calls && p.call > 0 && (
              <rect data-testid={`${testId}-call`} x={x(p.strike) - barW / 2} y={mid - h(p.call) - 1} width={barW} height={h(p.call)} rx={2} fill={COLOR.call} />
            )}
            {puts && p.put > 0 && (
              <rect data-testid={`${testId}-put`} x={x(p.strike) - barW / 2} y={mid + 1} width={barW} height={h(p.put)} rx={2} fill={COLOR.put} />
            )}
            <rect
              data-testid={`${testId}-hit`}
              x={x(p.strike) - Math.max(barW, 10) / 2}
              y={PAD.top}
              width={Math.max(barW, 10)}
              height={HEIGHT - PAD.top - PAD.bottom}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          </g>
        ))}
        {/* After the bars, so a label is never under one; the hover still reaches the bars.
            Every line before any label, so no line crosses a label (the price's spans its neighbours). */}
        {markers.map((m) => (
          <line
            key={`${m.key}-line`}
            data-testid={`${testId}-${m.key}-line`}
            x1={x(m.value as number)}
            x2={x(m.value as number)}
            y1={PAD.top}
            y2={HEIGHT - PAD.bottom}
            stroke={m.color}
            strokeDasharray={m.dash}
            pointerEvents="none"
          />
        ))}
        {markers.map((m) => {
          const text = `${m.text} ${money(m.value as number)}`;
          const row = labelled.indexOf(m.key);
          return (
            <g key={m.key} data-testid={`${testId}-${m.key}`} pointerEvents="none">
              {row >= 0 ? (
                <AxisText {...markerText(x(m.value as number), W)} y={PAD.top + 10 + 12 * row} halo>
                  {text}
                </AxisText>
              ) : (
                <title>{text}</title>
              )}
            </g>
          );
        })}
      </svg>
      {shown && (
        <Tooltip testId={`${testId}-tooltip`} left={x(shown.strike)} width={W}>
          <p className="text-strata-hi">Strike {money(shown.strike)}</p>
          {calls && <p>Calls {shown.call.toLocaleString("en-US")}</p>}
          {puts && <p>Puts {shown.put.toLocaleString("en-US")}</p>}
        </Tooltip>
      )}
    </div>
  );
}
