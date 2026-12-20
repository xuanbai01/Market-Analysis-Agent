/**
 * Each page as a browser draws it, from made-up answers: what it must show,
 * and that it passes `expectHealthy` (no uncaught error, no serious axe
 * problem, nothing wider than a phone's screen). Runs at a desktop and a
 * phone size (`playwright.config.ts`).
 */
import { expect, test } from "@playwright/test";

import { DEMO_INDEX, HELD_TO_EXPIRY, OVERVIEW, RAW_OPTIONS_REPORT, TRADES } from "./fixtures";
import { Fail, expectHealthy, mockApi, signIn } from "./mock-api";

test("the sign-in screen", async ({ page }) => {
  const watch = await mockApi(page, { "GET /v1/demo": DEMO_INDEX });
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Password")).toBeVisible();
  // Offered because the demo index lists a ticker.
  await expect(page.getByRole("link", { name: "See the read-only demo" })).toBeVisible();
  await expectHealthy(page, watch);
});

test("the trades journal, its panels and the underlying filter", async ({ page }) => {
  await signIn(page, { owner: true });
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/owner/trades": TRADES,
    "GET /v1/owner/trades/held-to-expiry": HELD_TO_EXPIRY,
  });
  await page.goto("/trades");
  await expect(page.getByTestId("journal-summary")).toBeVisible();
  for (const panel of ["scorecard", "what-works", "habits", "held-to-expiry"]) {
    await expect(page.getByTestId(panel)).toBeVisible();
  }
  await expect(page.getByTestId("held-row")).toHaveCount(3);
  await expectHealthy(page, watch);

  await page.getByTestId("trades-underlying-filter").selectOption("AMD");
  await expect(page.getByTestId("held-row")).toHaveCount(1);
  await expect(page.getByTestId("held-to-expiry")).toContainText("Holding it would have done better.");

  await page.getByTestId("trades-tab-transactions").click();
  await expect(page.getByTestId("trades-table")).toBeVisible();
  await expectHealthy(page, watch);
});

test("the options page", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/options/NVDA": RAW_OPTIONS_REPORT,
    "GET /v1/options/NVDA/read": new Fail(404, "There's nothing to read for NVDA."),
  });
  await page.goto("/options/NVDA");
  await expect(page.getByRole("heading", { name: /NVDA/ }).first()).toBeVisible();
  await expect(page.locator("svg").first()).toBeVisible();
  await expectHealthy(page, watch);
});
