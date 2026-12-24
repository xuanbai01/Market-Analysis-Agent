/**
 * Shared pieces for the options page's hand-rolled SVG charts: colors,
 * sizing, scales, axes and the hover tooltip. Calls and puts take the
 * lens palette's first two hues (blue, orange), validated on this surface
 * (#0e1116): colour-blind ΔE 26.8, normal 31.8, contrast over 3:1.
 */
import { useRef, useState, type ReactNode } from "react";

import type { Sentence } from "../../lib/options-text";
import { useMeasuredWidth } from "../../lib/use-measured-width";

export const COLOR = {
  surface: "#0e1116",
  grid: "#1f2630",
  axis: "#8892a0",
  ink: "#e6e9ef",
  hi: "#f5f7fb",
  band: "#7e9ad4",
  neutral: "#9aa4b2",
  call: "#3987e5",
  put: "#d95926",
};
export const FONT = "JetBrains Mono, monospace";
export const PAD = { top: 14, right: 20, bottom: 28, left: 68 };
const FALLBACK_WIDTH = 640;
// Below this the scales would squeeze; the chart scrolls sideways instead.
const MIN_WIDTH = 320;

export function useChartWidth(min = MIN_WIDTH): [(el: HTMLElement | null) => void, number] {
  const [ref, measured] = useMeasuredWidth();
  return [ref, Math.max(min, measured ?? FALLBACK_WIDTH)];
}

export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/** Days to expiry on a square-root scale: near-term expiries get room,
 *  and a cone at a constant vol (±σ√T) becomes straight. */
export function sqrtDays(maxDays: number, r0: number, r1: number): (days: number) => number {
  const root = Math.sqrt(Math.max(maxDays, 1));
  return (days) => r0 + (Math.sqrt(Math.max(days, 0)) / root) * (r1 - r0);
}

const DAY_TICKS = [7, 30, 90, 180, 365];

/** The standard horizons the expiries reach, or the farthest expiry's
 * days when every expiry is nearer than a week. */
export function dayTicks(maxDays: number): number[] {
  const ticks = DAY_TICKS.filter((d) => d <= maxDays);
  return ticks.length > 0 ? ticks : [Math.max(1, Math.round(maxDays))];
}

/** Hover bands for marks at sorted x positions: each runs to the midpoints
 * with its neighbours, so marks close together never overlap. */
export function hitBands(xs: number[], x0: number, x1: number): { left: number; width: number }[] {
  return xs.map((x, i) => {
    const left = i === 0 ? x0 : (xs[i - 1] + x) / 2;
    const right = i === xs.length - 1 ? x1 : (x + xs[i + 1]) / 2;
    return { left, width: Math.max(1, right - left) };
  });
}

export function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

export function money(v: number): string {
  return `$${v.toFixed(2)}`;
}

/** "2026-12-11" → "Dec 11"; with a year, "Dec 11, 2026". */
export function shortDate(iso: string, withYear = false): string {
  const [y, m, d] = iso.split("-").map(Number);
  const text = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(withYear ? { year: "numeric" } : {}),
  });
  return text;
}

/** A marker label beside its line: to the right, or to the left when the
 * line sits too near the chart's right edge for the text to fit. */
export function markerText(x: number, width: number): { x: number; anchor: "start" | "end" } {
  return x > width - PAD.right - 110 ? { x: x - 4, anchor: "end" } : { x: x + 4, anchor: "start" };
}

const AXIS_SIZE = 12;
// JetBrains Mono, like most monospace fonts, advances 0.6 em a character.
const MONO_ADVANCE = 0.6;

export function AxisText({
  x,
  y,
  anchor = "end",
  halo = false,
  children,
}: {
  x: number;
  y: number;
  anchor?: "start" | "middle" | "end";
  /** A box of the chart's background behind the label, so neither a bar
   * nor another marker's line shows through it. A ring round each letter
   * left the gaps between them open (#188). */
  halo?: boolean;
  children: ReactNode;
}) {
  const text = (
    <text x={x} y={y} textAnchor={anchor} fontSize={AXIS_SIZE} fill={COLOR.axis} fontFamily={FONT}>
      {children}
    </text>
  );
  if (!halo || typeof children !== "string") return text;
  const width = children.length * MONO_ADVANCE * AXIS_SIZE + 4;
  const left = anchor === "start" ? x - 2 : anchor === "end" ? x - width + 2 : x - width / 2;
  return (
    <g>
      <rect x={left} y={y - 11} width={width} height={15} rx={2} fill={COLOR.surface} />
      {text}
    </g>
  );
}

export function YGrid({ ticks, y, x0, x1, format }: { ticks: number[]; y: (v: number) => number; x0: number; x1: number; format: (v: number) => string }) {
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={y(t)} y2={y(t)} stroke={COLOR.grid} strokeWidth={1} />
          <AxisText x={x0 - 8} y={y(t) + 4}>
            {format(t)}
          </AxisText>
        </g>
      ))}
    </>
  );
}

export function Tooltip({ testId, left, width, children }: { testId: string; left: number; width: number; children: ReactNode }) {
  return (
    <div
      data-testid={testId}
      className="pointer-events-none absolute top-2 z-10 w-56 rounded-md border border-strata-border bg-strata-surface/95 p-2.5 font-mono text-xs text-strata-fg shadow-lg"
      style={{ left: Math.min(Math.max(0, left + 12), width - 230) }}
    >
      {children}
    </div>
  );
}

const TIP_WIDTH = 256; // w-64
const EDGE_ROOM = 16;

/** A ⓘ that explains a figure. Hover, focus or a tap opens it; leaving,
 * tapping elsewhere (blur) or Escape closes it. A click only ever opens:
 * a browser focuses the button on mousedown (or the pointer has entered
 * it), so a toggle on click would shut what that just opened. */
export function InfoTip({ label, text, testId }: { label: string; text: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  // A tip near the screen's right edge (a phone's right-hand tile) opens
  // leftward from the ⓘ instead of past the edge.
  const [leftward, setLeftward] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const show = () => {
    const box = anchor.current?.getBoundingClientRect();
    setLeftward(box !== undefined && box.left + TIP_WIDTH + EDGE_ROOM > window.innerWidth);
    setOpen(true);
  };
  return (
    <span ref={anchor} className="relative inline-block align-middle" onMouseEnter={show} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        data-testid={testId}
        aria-label={`About ${label}`}
        aria-expanded={open}
        onClick={show}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        className="ml-1 rounded-full px-0.5 text-caption leading-none text-strata-muted hover:text-strata-hi focus:text-strata-hi focus:outline-none"
      >
        ⓘ
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute ${leftward ? "right-0" : "left-0"} top-5 z-20 w-64 max-w-[calc(100vw-2rem)] rounded-md border border-strata-border bg-strata-surface p-2.5 text-left font-sans text-xs normal-case leading-snug tracking-normal text-strata-fg shadow-lg`}
        >
          {text}
        </span>
      )}
    </span>
  );
}

/** A sentence's text with its figures in bold. */
export function SentenceText({ sentence }: { sentence: Sentence }) {
  return (
    <>
      {sentence.map((part, i) =>
        typeof part === "string" ? <span key={i}>{part}</span> : <strong key={i} className="font-semibold text-strata-hi">{part.strong}</strong>,
      )}
    </>
  );
}

/** Label/value rows under a chart. */
/** Label and figure pairs under a chart, as many columns as fit 18rem each
 *  (one, as wide as the panel, when the panel is narrower), so a long pair
 *  ("Nov 20 (7 days)", "±12.1% · $144.32–$183.87") stays on one line in a
 *  half-width panel; on a phone the figure may wrap rather than overflow. */
export function StatsTable({ rows, testId }: { rows: { label: string; value: string }[]; testId?: string }) {
  if (rows.length === 0) return null;
  return (
    <dl data-testid={testId} className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-x-6 text-xs">
      {rows.map((r) => (
        <div key={r.label} className="flex justify-between gap-3 border-b border-strata-border/40 py-1">
          <dt className="text-strata-muted">{r.label}</dt>
          <dd className="text-right font-mono tabular-nums text-strata-fg sm:whitespace-nowrap">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-strata-dim">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: item.color }} aria-hidden="true" />
          {item.label}
        </span>
      ))}
    </div>
  );
}
