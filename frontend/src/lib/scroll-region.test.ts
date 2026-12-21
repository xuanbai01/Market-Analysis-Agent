import { afterEach, describe, expect, it, vi } from "vitest";

import { refreshScrollRegions, scrollRegion, watchScrollRegions } from "./scroll-region";

/** A box with a scroll region's attributes, its widths set as a browser would. */
function box(scrollWidth: number, clientWidth: number): HTMLElement {
  const el = document.createElement("div");
  for (const [name, value] of Object.entries(scrollRegion("Chart"))) el.setAttribute(name === "tabIndex" ? "tabindex" : name, String(value));
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => clientWidth });
  document.body.appendChild(el);
  return el;
}

function resize(el: HTMLElement, scrollWidth: number, clientWidth: number): void {
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => clientWidth });
}

function nextFrame(): Promise<void> {
  return new Promise((done) => setTimeout(() => requestAnimationFrame(() => done()), 0));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("scrollRegion", () => {
  it("names the box, makes it a group, and makes it focusable until it's measured", () => {
    expect(scrollRegion("Option chain")).toEqual({
      role: "group",
      "aria-label": "Option chain",
      tabIndex: 0,
      "data-scroll-region": "",
    });
  });
});

describe("refreshScrollRegions", () => {
  it("keeps a box that scrolls focusable", () => {
    const el = box(900, 360);
    refreshScrollRegions(document.body);
    expect(el.getAttribute("tabindex")).toBe("0");
  });

  it("takes the tab stop off a box with nothing to scroll", () => {
    const el = box(800, 800);
    refreshScrollRegions(document.body);
    expect(el.hasAttribute("tabindex")).toBe(false);
  });

  it("gives it back when the box narrows and scrolls again", () => {
    const el = box(800, 1200);
    refreshScrollRegions(document.body);
    resize(el, 800, 360);
    refreshScrollRegions(document.body);
    expect(el.getAttribute("tabindex")).toBe("0");
  });

  it("ignores a pixel of rounding", () => {
    const el = box(801, 800);
    refreshScrollRegions(document.body);
    expect(el.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves the focused box alone, so focus isn't pulled out from under the reader", () => {
    const el = box(900, 360);
    el.focus();
    resize(el, 800, 800);
    refreshScrollRegions(document.body);
    expect(el.getAttribute("tabindex")).toBe("0");
  });

  it("touches only scroll regions", () => {
    const other = document.createElement("div");
    other.setAttribute("tabindex", "0");
    document.body.appendChild(other);
    refreshScrollRegions(document.body);
    expect(other.getAttribute("tabindex")).toBe("0");
  });
});

describe("watchScrollRegions", () => {
  it("does nothing without ResizeObserver, so every box stays focusable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const el = box(800, 800);
    const stop = watchScrollRegions(document.body);
    expect(el.getAttribute("tabindex")).toBe("0");
    stop();
  });

  it("checks again when the focused box loses focus", async () => {
    const el = box(800, 800);
    el.focus();
    const stop = watchScrollRegions(document.body);
    await nextFrame();
    expect(el.getAttribute("tabindex")).toBe("0");
    el.blur();
    await nextFrame();
    expect(el.hasAttribute("tabindex")).toBe(false);
    stop();
  });

  it("checks again when text inside a box changes, as a live quote does", async () => {
    const el = box(800, 800);
    const cell = document.createTextNode("1.25");
    el.appendChild(cell);
    const stop = watchScrollRegions(document.body);
    await nextFrame();
    expect(el.hasAttribute("tabindex")).toBe(false);
    resize(el, 900, 800);
    cell.nodeValue = "1,234.25";
    await nextFrame();
    expect(el.getAttribute("tabindex")).toBe("0");
    stop();
  });

  it("refreshes on the next frame, and stops when asked", async () => {
    const el = box(800, 800);
    const stop = watchScrollRegions(document.body);
    await new Promise((done) => requestAnimationFrame(() => done(null)));
    expect(el.hasAttribute("tabindex")).toBe(false);
    stop();
  });
});
