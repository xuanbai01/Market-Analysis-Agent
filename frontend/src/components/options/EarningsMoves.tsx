/**
 * EarningsMoves — the move the options price through the next report,
 * against the moves the last reports made (signed bars). The implied move
 * is the average size of the move (√(2/π)·σ, not one sigma like the
 * cone's), drawn as a band at that size either way so a bar outside it
 * moved more than priced, and such a bar is drawn in amber with a key; when
 * it's refused, the reason is said instead and no bar is marked. Each bar
 * carries its move as a label when the bars are wide enough for one.
 */
import { useState } from "react";

import type { EarningsBlock, Timing } from "../../lib/options-schemas";
import { AxisText, COLOR, FONT, Legend, PAD, Tooltip, linear, money, pct, shortDate, useChartWidth } from "./chart-kit";
import { drawsEarnings } from "./draws";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const HEIGHT = 200;
// A move larger than the one priced for the next report (strata-cashflow).
const BEYOND = "#e8c277";
// A bar this wide or wider has room for its move as a label ("+12.3%").
const VALUE_LABEL_MIN_BAND = 52;

const TIMING: Record<Timing, string> = {
  before_open: "before the open",
  during: "during the session",
  after_close: "after the close",
  unknown: "time not given",
};

export function EarningsMoves({ earnings }: { earnings: EarningsBlock }) {
  const [ref, W] = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  const { past, implied_move: implied } = earnings;
  if (!drawsEarnings(earnings)) return null;

  // Headroom past the largest move, so its label clears the month names.
  const most = Math.max(...past.map((m) => Math.abs(m.move)), implied ?? 0, 0.01) * 1.3;
  const y = linear(-most, most, HEIGHT - PAD.bottom, PAD.top);
  const band = (W - PAD.left - PAD.right) / Math.max(past.length, 1);
  const barW = Math.min(28, band * 0.55);
  const cx = (i: number) => PAD.left + band * (i + 0.5);
  const shown = hover === null ? null : past[hover];
  const beyond = (move: number) => implied !== null && Math.abs(move) > implied;
  const signed = (move: number) => `${move > 0 ? "+" : ""}${pct(move)}`;

  return (
    <div ref={ref} className={`relative w-full overflow-x-auto ${SCROLL_FOCUS}`} data-testid="options-earnings" {...scrollRegion("Moves after past reports")}>
      <p data-testid="options-earnings-summary" className="mb-3 text-sm text-strata-dim">
        {earnings.next_date && (
          <>
            Next report {shortDate(earnings.next_date, true)}
            {earnings.next_timing ? `, ${TIMING[earnings.next_timing]}` : ""}
            {earnings.estimated ? " (estimated)" : ""}.{" "}
          </>
        )}
        {implied !== null ? (
          <>
            Options price an average move of <span className="text-strata-hi">{pct(implied)}</span>
            {earnings.implied_move_usd !== null && <> ({money(earnings.implied_move_usd)})</>} either way through it.{" "}
          </>
        ) : (
          earnings.refused && <>No implied move: {earnings.refused}. </>
        )}
        {past.length > 0 && earnings.past_mean_abs !== null && (
          <>
            {past.length > 1 ? `The last ${past.length} reports moved` : "The last report moved"}{" "}
            <span className="text-strata-hi">{pct(earnings.past_mean_abs)}</span>
            {past.length > 1 ? " on average." : "."}
          </>
        )}
      </p>
      {past.length > 0 && implied !== null && (
        <div data-testid="options-earnings-key">
          <Legend
            items={[
              { label: "Moved more than priced", color: BEYOND },
              { label: `Within the priced move (±${pct(implied)}, the band)`, color: COLOR.neutral },
            ]}
          />
        </div>
      )}
      {past.length > 0 && (
        <svg
          width={W}
          height={HEIGHT}
          viewBox={`0 0 ${W} ${HEIGHT}`}
          role="img"
          aria-label={`Moves after the last ${past.length} reports${implied !== null ? `, against an average move of ${pct(implied)} priced for the next` : ""}.`}
          onMouseLeave={() => setHover(null)}
        >
          {implied !== null && (
            <g data-testid="options-earnings-band">
              {/* Named in the key above, not on the chart, where a bar's own label could sit on it. */}
              <rect x={PAD.left} y={y(implied)} width={W - PAD.left - PAD.right} height={y(-implied) - y(implied)} fill={COLOR.band} fillOpacity={0.14} />
            </g>
          )}
          <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke={COLOR.grid} />
          {[most, -most].map((t) => (
            <AxisText key={t} x={PAD.left - 8} y={y(t) + 4}>{`${t > 0 ? "+" : ""}${pct(t, 0)}`}</AxisText>
          ))}
          {past.map((m, i) => (
            <g key={m.announced} opacity={hover === null || hover === i ? 1 : 0.5}>
              <rect
                data-testid="options-earnings-bar"
                data-beyond={beyond(m.move) ? "true" : "false"}
                x={cx(i) - barW / 2}
                y={Math.min(y(0), y(m.move))}
                width={barW}
                height={Math.max(1, Math.abs(y(m.move) - y(0)))}
                rx={2}
                fill={beyond(m.move) ? BEYOND : COLOR.neutral}
              />
              {band >= VALUE_LABEL_MIN_BAND && (
                <text
                  data-testid="options-earnings-value"
                  x={cx(i)}
                  y={m.move >= 0 ? y(m.move) - 5 : y(m.move) + 15}
                  textAnchor="middle"
                  fontSize={12}
                  fill={COLOR.ink}
                  fontFamily={FONT}
                >
                  {signed(m.move)}
                </text>
              )}
              <AxisText x={cx(i)} y={HEIGHT - 8} anchor="middle">
                {shortDate(m.announced).split(" ")[0] + ` '${m.announced.slice(2, 4)}`}
              </AxisText>
              <rect x={cx(i) - band / 2} y={PAD.top} width={band} height={HEIGHT - PAD.top - PAD.bottom} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          ))}
        </svg>
      )}
      {shown && hover !== null && (
        <Tooltip testId="options-earnings-tooltip" left={cx(hover)} width={W}>
          <p className="text-strata-hi">{shortDate(shown.announced, true)}</p>
          <p className="text-strata-dim">{TIMING[shown.timing]}</p>
          <p>
            {signed(shown.move)}
            {shown.spans_extra_day ? " (two sessions)" : ""}
          </p>
        </Tooltip>
      )}
    </div>
  );
}
