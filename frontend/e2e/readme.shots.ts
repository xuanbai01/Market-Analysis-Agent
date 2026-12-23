/**
 * The README's screenshots, from made-up data only (`e2e/fixtures.ts`,
 * `e2e/report.ts`): no real account, holding or trade. Run with
 * `npm run screenshots`; each page is shot at 1440×900 into docs/images.
 */
import { expect, test, type Page } from "@playwright/test";

import { HELD_TO_EXPIRY, OPEN_POSITIONS, OVERVIEW, POSITIONS_CHAIN, RAW_OPTIONS_REPORT, TRADES } from "./fixtures";
import { Fail, mockApi, signIn } from "./mock-api";
import { REPORT, prices } from "./report";

const OUT = "../docs/images";
const range = (url: URL) => url.searchParams.get("range") ?? "60D";
// One fixed moment for every shot, so "generated 4 days ago" and the days to
// expiry read the same each time they are regenerated (the fixtures' expiries
// are in December 2026).
const NOW = new Date("2026-11-16T15:00:10Z");

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

test("the dashboard", async ({ page }) => {
  await signIn(page);
  await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "POST /v1/research/ACME": REPORT,
    "GET /v1/market/ACME/prices": (url: URL) => prices("ACME", range(url)),
  });
  await page.goto("/symbol/ACME");
  await expect(page.getByTestId("analyst-view")).toBeVisible();
  await shoot(page, "readme-dashboard");
});

test("the options page", async ({ page }) => {
  await signIn(page);
  await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/options/NVDA": RAW_OPTIONS_REPORT,
    "GET /v1/options/NVDA/read": new Fail(404, "There's nothing to read for NVDA."),
  });
  await page.goto("/options/NVDA");
  await expect(page.getByTestId("options-tiles")).toBeVisible();
  await shoot(page, "readme-options");
});

test("the positions page", async ({ page }) => {
  await signIn(page, { owner: true });
  const nvdaOnly = (answer: unknown) => (url: URL) => (url.pathname.includes("/NVDA") ? answer : new Fail(404, "No options for this ticker."));
  await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/owner/positions": OPEN_POSITIONS,
    "GET /v1/options/*": nvdaOnly(RAW_OPTIONS_REPORT),
    "GET /v1/options/*/chain/*": nvdaOnly(POSITIONS_CHAIN),
    "GET /v1/market/*/prices": (url: URL) => prices(url.pathname.split("/")[3], "5Y"),
  });
  await page.goto("/positions");
  await expect(page.getByTestId("position-payoff-mark-maxpain").first()).toBeAttached();
  await shoot(page, "readme-positions");
});

test("the trades journal", async ({ page }) => {
  await signIn(page, { owner: true });
  await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/owner/trades": TRADES,
    "GET /v1/owner/trades/held-to-expiry": HELD_TO_EXPIRY,
  });
  await page.goto("/trades");
  await expect(page.getByTestId("journal-summary")).toBeVisible();
  await shoot(page, "readme-journal");
});
