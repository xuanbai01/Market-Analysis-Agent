/**
 * A box that scrolls sideways (a chart or table wider than a phone) must be
 * reachable by keyboard, or its far side can't be read without a mouse
 * (WCAG 2.1.1; axe's scrollable-region-focusable, found by the browser
 * tests). Spread `scrollRegion(label)` on it and add `SCROLL_FOCUS` to its
 * classes: it takes focus, says what it holds, and shows a ring when focused
 * from the keyboard. A group, not a region, so each chart isn't a landmark.
 */
export function scrollRegion(label: string) {
  return { role: "group", "aria-label": label, tabIndex: 0 } as const;
}

export const SCROLL_FOCUS = "focus:outline-none focus-visible:ring-1 focus-visible:ring-strata-highlight";
