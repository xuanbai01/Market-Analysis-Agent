/**
 * Labels for vertical lines on a chart (the price now, max pain, the walls),
 * placed in rows at the top so none overlap: each sits to the right of its
 * line, or to the left near the chart's right edge, on the first row it fits.
 */
export interface Placed {
  key: string;
  text: string;
  /** Where the text is anchored. */
  x: number;
  anchor: "start" | "end";
  row: number;
}

/** About one character's width at the charts' 11 px monospace. */
const CHAR_WIDTH = 6.6;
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
      const end = item.x + GAP + w > width - GAP;
      const box: [number, number] = end ? [item.x - GAP - w, item.x - GAP] : [item.x + GAP, item.x + GAP + w];
      const fits = (row: [number, number][]) => row.every(([l, r]) => box[1] + ROOM <= l || box[0] >= r + ROOM);
      const found = taken.findIndex(fits);
      const row = found === -1 ? rows - 1 : found;
      taken[row].push(box);
      return { key: item.key, text: item.text, x: end ? item.x - GAP : item.x + GAP, anchor: end ? "end" : "start", row };
    });
}
