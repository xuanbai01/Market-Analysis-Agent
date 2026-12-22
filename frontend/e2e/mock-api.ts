/**
 * The browser tests' backend: each `/v1/...` call the page makes is answered
 * from a made-up fixture, matched by method and path (`*` is one path
 * segment). A call nothing answers gets a 404 and is recorded, so a test
 * fails when the page starts asking for something new. The checks every
 * page gets live here too: no uncaught error, no file of the app's own that
 * failed to load, no serious accessibility problem (axe), no chart text
 * under 4.5:1 (which axe doesn't check), a tab stop on each box that
 * scrolls and on none that fits, and no page wider than the screen.
 */
import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";

/** A failed answer: the route's RFC 7807 shape, which the app reads its title from. */
export class Fail {
  constructor(
    readonly status: number,
    readonly title: string,
  ) {}
}

export type Answer = unknown | Fail | ((url: URL) => unknown | Fail);

export interface Watch {
  /** "GET /v1/..." for each call no fixture answered. */
  unmocked: string[];
  /**
   * Uncaught exceptions, console errors, and the app's own files (scripts,
   * styles, fonts) that failed to load. An API call's status is the
   * fixture's choice, so it isn't one.
   */
  errors: string[];
}

/** A call to the API: the app's backend is this same origin in the tests (`playwright.config.ts`). */
function isApi(url: URL): boolean {
  return url.pathname.startsWith("/v1/");
}

function pattern(route: string): RegExp {
  const escaped = route.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
  return new RegExp(`^${escaped}$`);
}

export async function mockApi(page: Page, routes: Record<string, Answer>): Promise<Watch> {
  const watch: Watch = { unmocked: [], errors: [] };
  const table = Object.entries(routes).map(([route, answer]) => [pattern(route), answer] as const);
  await page.route(isApi, async (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname}`;
    const found = table.find(([re]) => re.test(key));
    if (!found) {
      watch.unmocked.push(key);
      return route.fulfill({ status: 404, contentType: "application/problem+json", json: { title: "Not mocked." } });
    }
    const answer = typeof found[1] === "function" ? (found[1] as (url: URL) => unknown)(url) : found[1];
    if (answer instanceof Fail) {
      return route.fulfill({ status: answer.status, contentType: "application/problem+json", json: { title: answer.title } });
    }
    return route.fulfill({ json: answer });
  });
  page.on("pageerror", (err) => watch.errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    // Every failed load also logs "Failed to load resource", without saying
    // what: the two handlers below record the ones that matter.
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) watch.errors.push(msg.text());
  });
  page.on("response", (res) => {
    const url = new URL(res.url());
    if (res.status() >= 400 && !isApi(url)) watch.errors.push(`${res.status()} ${url.pathname}`);
  });
  page.on("requestfailed", (req) => {
    const url = new URL(req.url());
    if (!isApi(url)) watch.errors.push(`failed to load ${url.pathname}: ${req.failure()?.errorText ?? "unknown"}`);
  });
  return watch;
}

/** Signed in, and with the owner key when asked: the values are the tests' own. */
export async function signIn(page: Page, { owner = false }: { owner?: boolean } = {}): Promise<void> {
  await page.addInitScript((withOwner) => {
    window.localStorage.setItem("market-agent.auth-token", "e2e-shared-secret");
    if (withOwner) window.localStorage.setItem("market-agent.owner-key", "e".repeat(40));
  }, owner);
}

/**
 * Chart text under its contrast floor against the box behind it, with
 * every opacity on the way: axe checks no text inside an SVG, so a chart's
 * axis labels could keep a grey nothing else may use (#165's review found
 * two). Runs in the page, so it's self-contained.
 */
function chartTextBelowFloor(): string[] {
  const rgba = (css: string): number[] | null => {
    const m = css.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const luminance = (c: number[]) => {
    const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  // The backgrounds from the text out to the first opaque one, laid over
  // each other from the bottom: a translucent card shows what's under it.
  const behind = (el: Element): number[] => {
    const layers: number[][] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      if (c && c[3] >= 1) break;
    }
    return layers.reverse().reduce((under, c) => under.map((v, i) => c[i] * c[3] + v * (1 - c[3])), [255, 255, 255]);
  };
  const found = new Set<string>();
  for (const text of Array.from(document.querySelectorAll("svg text"))) {
    const label = text.textContent?.trim() ?? "";
    const box = text.getBoundingClientRect();
    const style = getComputedStyle(text);
    const fill = rgba(style.fill);
    if (!label || box.width === 0 || style.visibility === "hidden" || !fill) continue;
    let alpha = fill[3] * Number(style.fillOpacity || 1);
    for (let n: Element | null = text; n; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity || 1);
    const bg = behind(text);
    const seen = fill.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha));
    const [hi, lo] = [luminance(seen), luminance(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    // WCAG's large text is 24 px, or 18.66 px bold; chart text is smaller.
    const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) found.add(`${ratio.toFixed(2)}:1 ${style.fill} "${label.slice(0, 24)}"`);
  }
  return Array.from(found).slice(0, 12);
}

/** What every page must pass once it has drawn. */
export async function expectHealthy(page: Page, watch: Watch): Promise<void> {
  // Settled first: a chart draws at a fallback width until it has measured
  // its box, and axe would read that frame as a scrolling region.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(watch.unmocked, "calls no fixture answered").toEqual([]);
  expect(watch.errors, "uncaught errors and console errors").toEqual([]);
  // The layout width, not window.innerWidth: on an emulated phone Chrome zooms
  // out to fit a page that overflows, and innerWidth grows with it, so until
  // 2026-12-22 this compared the page with itself and passed (the options page
  // was 459 px wide on a 412 px phone).
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(width[0], "the page is wider than the screen").toBeLessThanOrEqual(width[1]);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = axe.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.nodes.length}): ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(serious, "serious accessibility problems").toEqual([]);
  expect(await page.evaluate(chartTextBelowFloor), "chart text under 4.5:1").toEqual([]);
  expect(await page.evaluate(textUnderSize, MIN_TEXT_PX), `text under ${MIN_TEXT_PX} px`).toEqual([]);
  expect(await page.evaluate(scrollStopsOutOfStep), "scroll boxes focusable exactly when they scroll").toEqual([]);
}

/** The smallest text a page may show, in CSS pixels, chart text included.
 *  Until 2026-12 most labels and captions were 10–11 px (docs/changelog.md). */
const MIN_TEXT_PX = 12;

/** Shown text smaller than `min` px, HTML and SVG alike: each as its size
 *  and its first words, at most 12. Text in a closed `<details>` isn't shown,
 *  so it isn't counted until it opens. Runs in the page, so it's
 *  self-contained. */
function textUnderSize(min: number): string[] {
  const found = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const el = node.parentElement;
    if (!text || !el) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (style.visibility === "hidden" || box.width === 0 || box.height === 0) continue;
    if (el.closest("details:not([open])") && !el.closest("summary")) continue;
    const px = parseFloat(style.fontSize);
    if (px < min) found.add(`${px}px "${text.slice(0, 32)}"`);
  }
  return Array.from(found).slice(0, 12);
}

/** Each shown scroll region whose tab stop doesn't match whether it scrolls
 *  (`watchScrollRegions`): a box that scrolls must take focus, and one that
 *  fits shouldn't be a stop for nothing. The focused box keeps its stop by
 *  design, so it isn't counted. */
function scrollStopsOutOfStep(): string[] {
  return Array.from(document.querySelectorAll("[data-scroll-region]"))
    .filter((box) => box.getBoundingClientRect().width > 0 && box !== document.activeElement)
    .map((box) => ({
      label: box.getAttribute("aria-label"),
      scrolls: box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1,
      stop: box.getAttribute("tabindex") === "0",
    }))
    .filter((box) => box.scrolls !== box.stop)
    .map((box) => `${box.label}: ${box.scrolls ? "scrolls, but no tab stop" : "fits, but a tab stop"}`);
}
