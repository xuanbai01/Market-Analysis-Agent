/**
 * Labels for vertical lines on a chart (the price now, max pain, the walls),
 * placed in rows so none overlap: each sits to the right of its line, or to
 * the left near the chart's right edge, on the first row it fits. A label
 * with room on neither side is pulled inside the chart. More labels than
 * rows share the last row (the payoff chart has three at most).
 */
export interface Placed {
  key: string;
  text: string;
  /** Where the text is anchored. */
  x: number;
  anchor: "start" | "end";
  row: number;
}

/** One character's width at the charts' 12 px monospace (0.6 em). */
export const CHAR_WIDTH = 7.2;
const GAP = 4;
const ROOM = 6;

export function placeLabels(
  items: { key: string; x: number; text: string }[],
  width: number,
  { rows = 3 }: { rows?: number } = {},
): Placed[] {
  const taken: [number, number][][] = Array.from({ length: rows }, () => []);
  return [...items]
    .sort((a, b) => a.x - b.x)
    .map((item) => {
      const w = item.text.length * CHAR_WIDTH;
      const rightFits = item.x + GAP + w <= width - GAP;
      const end = !rightFits && item.x - GAP - w >= 0;
      // Neither side has room: start it where the whole label stays inside.
      const start = rightFits || end ? item.x + GAP : Math.max(0, Math.min(item.x + GAP, width - GAP - w));
      const box: [number, number] = end ? [item.x - GAP - w, item.x - GAP] : [start, start + w];
      const fits = (row: [number, number][]) => row.every(([l, r]) => box[1] + ROOM <= l || box[0] >= r + ROOM);
      const found = taken.findIndex(fits);
      const row = found === -1 ? rows - 1 : found;
      taken[row].push(box);
      return { key: item.key, text: item.text, x: end ? item.x - GAP : start, anchor: end ? "end" : "start", row };
    });
}
