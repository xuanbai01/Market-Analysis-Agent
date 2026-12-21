import { describe, expect, it } from "vitest";

import { placeLabels } from "./label-rows";

describe("placeLabels", () => {
  it("keeps labels far apart on the first row, to the right of their line", () => {
    const placed = placeLabels([{ key: "a", x: 100, text: "Now $162" }, { key: "b", x: 400, text: "max pain" }], 800);
    expect(placed.map((p) => [p.key, p.row, p.anchor])).toEqual([["a", 0, "start"], ["b", 0, "start"]]);
    expect(placed[0].x).toBe(104);
  });

  it("drops a label that would overlap onto the next row", () => {
    const placed = placeLabels([{ key: "a", x: 100, text: "Now $162" }, { key: "b", x: 130, text: "call wall" }], 800);
    expect(placed.find((p) => p.key === "b")?.row).toBe(1);
  });

  it("anchors a label near the right edge to the left of its line", () => {
    const [p] = placeLabels([{ key: "a", x: 790, text: "call wall" }], 800);
    expect(p.anchor).toBe("end");
    expect(p.x).toBe(786);
  });

  it("stops at the last row when every row is taken", () => {
    const items = [0, 1, 2, 3].map((i) => ({ key: String(i), x: 100 + i, text: "label" }));
    expect(placeLabels(items, 800, { rows: 3 }).map((p) => p.row)).toEqual([0, 1, 2, 2]);
  });
});
