/**
 * A box that scrolls sideways (a chart or table wider than a phone) must be
 * reachable by keyboard, or its far side can't be read without a mouse
 * (WCAG 2.1.1; axe's scrollable-region-focusable, found by the browser
 * tests). Spread `scrollRegion(label)` on it and add `SCROLL_FOCUS` to its
 * classes: it takes focus, says what it holds, and shows a ring when focused
 * from the keyboard. A group, not a region, so each chart isn't a landmark.
 *
 * Only a box that scrolls needs the tab stop: at a wide window most charts
 * fit, and a stop with nothing to scroll is one more key press for nothing.
 * `watchScrollRegions`, started once at load, takes it off a box that fits
 * and puts it back when the box narrows. A box starts focusable, so if the
 * watcher never runs every box can still be reached.
 */
const MARK = "data-scroll-region";

export function scrollRegion(label: string) {
  return { role: "group", "aria-label": label, tabIndex: 0, [MARK]: "" } as const;
}

// `relative` too: a box positioned absolutely inside (a screen-reader-only
// label, say) is clipped by the scroll box only when the box is its containing
// block. Until 2026-12-22 one in the journal's table widened a phone's page to 601 px.
export const SCROLL_FOCUS = "relative focus:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight";

/** More to show than fits, sideways or down; a pixel of rounding isn't. */
function scrolls(box: Element): boolean {
  return box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1;
}

/** Each scroll region in `root` focusable exactly when it scrolls. The
 *  focused one keeps its stop, so focus isn't pulled out from under it. */
export function refreshScrollRegions(root: ParentNode): void {
  for (const box of Array.from(root.querySelectorAll(`[${MARK}]`))) {
    if (scrolls(box)) {
      if (box.getAttribute("tabindex") !== "0") box.setAttribute("tabindex", "0");
    } else if (box.hasAttribute("tabindex") && box !== document.activeElement) {
      box.removeAttribute("tabindex");
    }
  }
}

/**
 * Keeps `refreshScrollRegions` current: on a box's resize, on any change to
 * the page that can change what a box holds (nodes, text, or a chart's
 * width, style or class), and when focus leaves a box, whose stop was kept
 * while it held focus; at most once a frame. Returns a function that stops it.
 */
export function watchScrollRegions(root: HTMLElement = document.body): () => void {
  if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const observed = new Set<Element>();
  let frame = 0;
  const refresh = () => {
    frame = 0;
    for (const box of observed) {
      if (!box.isConnected) {
        sizes.unobserve(box);
        observed.delete(box);
      }
    }
    for (const box of Array.from(root.querySelectorAll(`[${MARK}]`))) {
      if (!observed.has(box)) {
        observed.add(box);
        sizes.observe(box);
      }
    }
    refreshScrollRegions(root);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(refresh);
  };
  const sizes = new ResizeObserver(schedule);
  const changes = new MutationObserver(schedule);
  changes.observe(root, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["width", "style", "class"],
  });
  root.addEventListener("focusout", schedule);
  schedule();
  return () => {
    root.removeEventListener("focusout", schedule);
    changes.disconnect();
    sizes.disconnect();
    cancelAnimationFrame(frame);
  };
}
