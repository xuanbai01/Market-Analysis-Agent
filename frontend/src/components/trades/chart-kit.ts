/**
 * What the /trades page's charts share: the gain and loss colours, the
 * running total's, the rounded bar, the money formats.
 *
 * Gain and loss are the app's green and red, set apart in lightness so they
 * stay apart under red-green colour blindness (the dataviz validator, dark
 * surface #0e1116: deutan ΔE 12.5; the strata-pos/neg pair measures 4.1).
 * Bars also carry the sign by direction from the zero line, so colour never
 * carries it alone. Text keeps the strata text tokens.
 */
export const GAIN = "#52b07c";
export const LOSS = "#b84a45";
export const TOTAL = "#5b8def"; // the running total's line
export const NEUTRAL = "#8892a0"; // strata-dim: fees, a position closed at nothing
export const GRID = "#1f2630"; // strata-line
export const AXIS_TEXT = "#7a8494"; // strata-muted
export const ZERO_LINE = "#5e6878"; // a line: 3:1 or more on canvas, surface and raise
export const SURFACE = "#0e1116"; // strata-surface: the ring around a marker
export const INK = "#e6e9ef"; // strata-fg: a direct label
export const LABEL_STYLE = { fontSize: 12, fontFamily: "var(--font-mono, monospace)" };
export const CHAR_W = 7.2; // a 12 px JetBrains Mono glyph (0.6 em)
const RADIUS = 4;

/** A bar from the zero line to ``end``, its far end rounded. */
export function barPath(x: number, w: number, zero: number, end: number): string {
  const r = Math.min(RADIUS, w / 2, Math.abs(end - zero));
  if (end <= zero) {
    return `M${x},${zero} V${end + r} Q${x},${end} ${x + r},${end} H${x + w - r} Q${x + w},${end} ${x + w},${end + r} V${zero} Z`;
  }
  return `M${x},${zero} V${end - r} Q${x},${end} ${x + r},${end} H${x + w - r} Q${x + w},${end} ${x + w},${end - r} V${zero} Z`;
}

const toCents = (v: number) => Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "+$1,234.56", "−$3.10", "$0.00". */
export function signedCents(v: number): string {
  return `${v > 0.004 ? "+" : v < -0.004 ? "−" : ""}$${toCents(v)}`;
}

/** "$3.50": an amount with no sign to read, such as fees. */
export function plainCents(v: number): string {
  return `${v < -0.004 ? "−" : ""}$${toCents(v)}`;
}
