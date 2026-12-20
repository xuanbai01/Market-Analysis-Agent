/**
 * The browser tests' backend: each `/v1/...` call the page makes is answered
 * from a made-up fixture, matched by method and path (`*` is one path
 * segment). A call nothing answers gets a 404 and is recorded, so a test
 * fails when the page starts asking for something new. The checks every
 * page gets live here too: no uncaught error, no serious accessibility
 * problem (axe), and on a phone, no page wider than the screen.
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
  /** Uncaught exceptions and console errors, network statuses aside. */
  errors: string[];
}

function pattern(route: string): RegExp {
  const escaped = route.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
  return new RegExp(`^${escaped}$`);
}

export async function mockApi(page: Page, routes: Record<string, Answer>): Promise<Watch> {
  const watch: Watch = { unmocked: [], errors: [] };
  const table = Object.entries(routes).map(([route, answer]) => [pattern(route), answer] as const);
  await page.route(/\/v1\//, async (route) => {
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
    // A fixture's 4xx/5xx shows as "Failed to load resource": the test chose it.
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) watch.errors.push(msg.text());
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
