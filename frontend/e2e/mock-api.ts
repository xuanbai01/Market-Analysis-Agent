/**
 * The browser tests' backend: each `/v1/...` call the page makes is answered
 * from a made-up fixture, matched by method and path (`*` is one path
 * segment). A call nothing answers gets a 404 and is recorded, so a test
 * fails when the page starts asking for something new. The checks every
 * page gets live here too: no uncaught error, no file of the app's own that
 * failed to load, no serious accessibility problem (axe), and no page wider
 * than the screen.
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

/** What every page must pass once it has drawn. */
export async function expectHealthy(page: Page, watch: Watch): Promise<void> {
  // Settled first: a chart draws at a fallback width until it has measured
  // its box, and axe would read that frame as a scrolling region.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(watch.unmocked, "calls no fixture answered").toEqual([]);
  expect(watch.errors, "uncaught errors and console errors").toEqual([]);
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width[0], "the page is wider than the screen").toBeLessThanOrEqual(width[1]);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = axe.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.nodes.length}): ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(serious, "serious accessibility problems").toEqual([]);
}
