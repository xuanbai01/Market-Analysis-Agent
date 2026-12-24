/**
 * Each page as a browser draws it, from made-up answers: what it must show,
 * and that it passes `expectHealthy` (no uncaught error, no serious axe
 * problem, nothing wider than a phone's screen). Runs at a desktop and a
 * phone size (`playwright.config.ts`).
 */
import { expect, test } from "@playwright/test";

import {
  DEMO_INDEX,
  FUND_OVERVIEW,
  FUND_REPORT,
  MACRO,
  HELD_TO_EXPIRY,
  LENS,
  LENSES,
  OPEN_POSITIONS,
  OPTIONS_WITH_KEY_STATS,
  SCREENER,
  OVERVIEW,
  PAST_REPORTS,
  POSITIONS_CHAIN,
  RAW_OPTIONS_REPORT,
  TRADES,
  rollQuotes,
  openInterest,
} from "./fixtures";
import { Fail, expectHealthy, mockApi, signIn } from "./mock-api";
import { DISTRESSED_REPORT, PEER_REPORT, REPORT, prices } from "./report";

const range = (url: URL) => url.searchParams.get("range") ?? "60D";

/** What the healthy report lights: one test id per card, or per part of one. */
const DASHBOARD_PARTS = [
  "header-pills",
  "line-chart",
  "analyst-view",
  "key-figure",
  "quality-stat",
  "multi-line",
  "next-print",
  "recent-prints",
  "cell-trailing_pe",
  "cell-forward_pe",
  "cell-p_s",
  "cell-ev_ebitda",
  "own-history-panel",
  "per-share-panel-topline",
  "cash-capital-tile",
  "net-cash-highlight",
  "cash-runway-tile",
  "capital-returns-card",
  "shareholder-yield",
  "risk-category-bars",
  "macro-panel",
  "insider-card",
  "insider-person",
  "insider-holders",
  "context-band",
  "business-summary",
  "business-peers",
];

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
    // With positioning, so max pain and the walls draw on the open interest chart.
    "GET /v1/options/NVDA": OPTIONS_WITH_KEY_STATS,
    "GET /v1/options/NVDA/read": new Fail(404, "There's nothing to read for NVDA."),
    // The strategy's pre-trade check: five years of closes.
    "GET /v1/market/NVDA/prices": prices("NVDA", "5Y"),
  });
  await page.goto("/options/NVDA");
  await expect(page.getByRole("heading", { name: /NVDA/ }).first()).toBeVisible();
  // The page's own drawing: the first svg on a phone is the hidden sidebar's.
  await expect(page.getByTestId("options-tiles")).toBeVisible();
  await expect(page.locator("main svg[role='img']").first()).toBeVisible();
  await expect(page.getByTestId("options-key-stats").getByRole("group", { name: "The stock" })).toBeVisible();
  await expect(page.getByTestId("options-oi-call-wall-line")).toBeAttached();
  await expect(page.getByTestId("options-oi-put-wall-line")).toBeAttached();
  await expect(page.getByTestId("options-top-oi-block-stats")).toContainText(/Call wall\s*\$175\.00/);
  const check = page.getByTestId("pretrade");
  await expect(check.getByTestId("pretrade-history")).toContainText("would have left it in profit");
  await expect(check.getByTestId("pretrade-report")).toContainText("NVDA reports on Nov 17, before this expiry");
  await expectHealthy(page, watch);
});

test("the options page with the owner key: the strategy's fees and the owner's record", async ({ page }) => {
  await signIn(page, { owner: true });
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/options/NVDA": OPTIONS_WITH_KEY_STATS,
    "GET /v1/options/NVDA/read": new Fail(404, "There's nothing to read for NVDA."),
    "GET /v1/market/NVDA/prices": prices("NVDA", "5Y"),
    // The IV history panel's read: not this test's subject.
    "GET /v1/owner/options/NVDA/history": new Fail(422, "tastytrade has no history for NVDA."),
    "GET /v1/owner/trades": TRADES,
  });
  await page.goto("/options/NVDA");
  const owner = page.getByTestId("pretrade-owner");
  await expect(owner.getByTestId("pretrade-fees")).toContainText("at your average per contract");
  await expect(owner.getByTestId("pretrade-record-row").nth(1)).toContainText(/NVDA\s*3 closed/);
  await expectHealthy(page, watch);
});

test("a fund's options page: its macro events and the VIX curve", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": FUND_OVERVIEW,
    "GET /v1/options/SPY": FUND_REPORT,
    "GET /v1/options/SPY/macro": MACRO,
    "GET /v1/options/SPY/read": new Fail(404, "There's nothing to read for SPY."),
    "GET /v1/market/SPY/prices": prices("SPY", "5Y"),
  });
  await page.goto("/options/SPY");
  const macro = page.getByTestId("options-macro-panel");
  await expect(macro.getByTestId("macro-event")).toHaveCount(3);
  await expect(macro.getByRole("img", { name: /^FOMC decision on Dec 9: ±1\.10% against/ })).toBeVisible();
  await expect(macro).toContainText("the listed expiries don't separate it from the FOMC decision on Dec 9");
  await expect(page.getByTestId("options-term-reference")).toHaveCount(4);
  // The strategy's check lists the same events before its Dec 11 expiry.
  await expect(page.getByTestId("pretrade").getByTestId("pretrade-event")).toHaveCount(3);
  await expect(page.getByTestId("pretrade").getByTestId("pretrade-event").last()).toContainText("no move priced");
  await expectHealthy(page, watch);
});

test("the walls page: SPY, QQQ and NVDA over a window of expiries", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/options/SPY/open-interest": openInterest("SPY", 700),
    "GET /v1/options/QQQ/open-interest": openInterest("QQQ", 600),
    "GET /v1/options/NVDA/open-interest": openInterest("NVDA", 140),
  });
  await page.goto("/walls");
  await expect(page.getByTestId("walls-title")).toBeVisible();
  await expect(page.getByTestId("walls-summary")).toHaveCount(3);
  await expect(page.getByTestId("walls-oi")).toHaveCount(3);
  await page.getByRole("button", { name: "≤30D" }).click();
  await expect(page.getByRole("region", { name: "SPY walls" }).getByTestId("walls-summary")).toContainText("every strike of 3 expiries");
  await page.getByLabel("One expiry").selectOption("2027-01-15");
  // One expiry has a max pain (marked on the chart; on a phone, named in its legend).
  await expect(page.getByRole("region", { name: "NVDA walls" }).getByTestId("walls-stats")).toContainText(/Max pain\s*\$140/);
  await expectHealthy(page, watch);
});

test("the navigation: the sidebar on a desktop, a bar and a More sheet on a phone", async ({ page }, info) => {
  await signIn(page, { owner: true });
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/owner/trades": TRADES,
    "GET /v1/owner/trades/held-to-expiry": HELD_TO_EXPIRY,
  });
  await page.goto("/trades");
  await expect(page.getByTestId("journal-summary")).toBeVisible();
  const bar = page.getByTestId("phone-nav");
  if (info.project.name === "phone") {
    // The rail took about 15% of a phone's width until 2026-12-22.
    await expect(page.locator("#app-sidebar")).toBeHidden();
    await expect(bar).toBeVisible();
    // The trading loop first (ADR 0010, amended 2026-12-22).
    await expect(bar.getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/SPY");
    await expect(bar.getByRole("link", { name: "Positions" })).toBeVisible();
    // The page keeps room at its end, so the bar never covers it.
    const [room, barHeight] = await page.evaluate(() => [
      parseFloat(getComputedStyle(document.querySelector("main") as HTMLElement).paddingBottom),
      (document.querySelector("[data-testid='phone-nav']") as HTMLElement).getBoundingClientRect().height,
    ]);
    expect(room).toBeGreaterThanOrEqual(barHeight);
    await bar.getByRole("button", { name: "More" }).click();
    const sheet = page.getByRole("dialog", { name: "More" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Trades" })).toHaveAttribute("aria-current", "page");
    await expect(sheet.getByRole("navigation", { name: "Research" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expectHealthy(page, watch);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  } else {
    const sidebar = page.locator("#app-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(bar).toBeHidden();
    // Trade first, Research last; Options opens SPY for a new visitor.
    await expect(sidebar.getByRole("heading", { name: "Trade" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Options" })).toHaveAttribute("href", "/options/SPY");
    await expect(sidebar.getByRole("link", { name: "Trades" })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("navigation", { name: "Research" }).getByRole("link", { name: "Lenses" })).toBeVisible();
  }
  await expectHealthy(page, watch);
});

test("the dashboard, every card", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "POST /v1/research/ACME": REPORT,
    "GET /v1/market/ACME/prices": (url: URL) => prices("ACME", range(url)),
  });
  await page.goto("/symbol/ACME");
  await expect(page.getByText("Acme Devices Inc.", { exact: true })).toBeVisible();
  for (const part of DASHBOARD_PARTS) {
    await expect(page.getByTestId(part).first(), part).toBeVisible();
  }
  await expect(page.getByTestId("card-narrative")).toHaveCount(6);
  await expect(page.locator('[data-row="dashboard-row-3"]')).toHaveAttribute("data-row-content", "valuation-growth");
  await expectHealthy(page, watch);
});

test("the demo dashboard, for a distressed name", async ({ page }) => {
  const watch = await mockApi(page, {
    "GET /v1/demo": { symbols: [{ symbol: "ACME", name: "Acme Devices Inc.", generated_at: REPORT.generated_at }] },
    "GET /v1/demo/research/ACME": DISTRESSED_REPORT,
    "GET /v1/demo/market/ACME/prices": (url: URL) => prices("ACME", range(url)),
  });
  await page.goto("/demo/ACME");
  await expect(page.getByText("Acme Devices Inc.", { exact: true })).toBeVisible();
  // The survival story first, and the tool that found nothing named.
  await expect(page.locator('[data-row="dashboard-row-3"]')).toHaveAttribute("data-row-content", "cash-risk-macro");
  await expect(page.getByTestId("missing-data")).toBeVisible();
  await expect(page.getByTestId("insider-card")).toHaveCount(0);
  await expectHealthy(page, watch);
});

test("the positions page, at a glance", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-16T15:00:10Z")); // the fixtures' expiries are in December 2026
  await signIn(page, { owner: true });
  const nvdaOnly = (answer: unknown) => (url: URL) => (url.pathname.includes("/NVDA") ? answer : new Fail(404, "No options for this ticker."));
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/owner/positions": OPEN_POSITIONS,
    "GET /v1/options/*": nvdaOnly(RAW_OPTIONS_REPORT),
    "GET /v1/options/*/chain/*": nvdaOnly(POSITIONS_CHAIN),
    "GET /v1/market/*/prices": (url: URL) => prices(url.pathname.split("/")[3], "5Y"),
    "GET /v1/owner/options/*/roll/*": rollQuotes,
  });
  await page.goto("/positions");
  await expect(page.getByTestId("positions-total-pnl")).toContainText("+$1,310");
  await expect(page.getByTestId("positions-overview-row")).toHaveCount(2);
  // The digest: NVDA's short call half a sigma off, and a report before its expiry.
  const watch1 = page.getByTestId("positions-watch-row");
  await expect(watch1).toHaveCount(1);
  await expect(watch1).toContainText("short $175 call");
  await expect(watch1).toContainText("reports Nov 17");
  const nvda = page.getByTestId("position-group").first();
  await expect(nvda.getByTestId("position-pnl")).toHaveText("+$1,400");
  await expect(nvda.getByTestId("position-badge-earnings")).toBeVisible();
  await expect(nvda.getByTestId("position-odds-market").getByRole("img")).toBeVisible();
  await expect(nvda.getByTestId("position-payoff-mark-maxpain")).toBeAttached();
  await expectHealthy(page, watch);

  await nvda.getByText("Legs, quotes and the figures in words").click();
  await expect(nvda.getByTestId("position-legs")).toBeVisible();
  await expectHealthy(page, watch);

  // The roll, read on demand: SPY's long put out to January, a debit.
  const spy = page.getByTestId("position-group").nth(1);
  await spy.getByTestId("position-roll-toggle").click();
  await expect(spy.getByTestId("roll-net-mid")).toContainText("Debit");
  await expect(spy.getByTestId("roll-expiry")).toHaveValue("2027-01-15");
  await expectHealthy(page, watch);
});

test("Today: the index cards, the owner's positions and the watchlist screener", async ({ page }) => {
  await signIn(page, { owner: true });
  await page.addInitScript(() => window.localStorage.setItem("market-agent.watchlist", JSON.stringify(["NVDA", "KO", "ZZZZ"])));
  // Each ETF priced as the fixture's chain, a day's change on top.
  const etf = (url: URL) => ({ ...RAW_OPTIONS_REPORT, symbol: url.pathname.split("/")[3], spot: 600, previous_close: 597 });
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/options/*": etf,
    "GET /v1/owner/positions": OPEN_POSITIONS,
    "GET /v1/owner/screener": SCREENER,
  });
  await page.goto("/");
  await expect(page.getByTestId("today-title")).toBeVisible();
  for (const symbol of ["SPY", "QQQ", "IWM"]) {
    const card = page.getByRole("region", { name: `${symbol} options` });
    await expect(card.getByTestId("today-change")).toHaveText("+0.50% on Nov 13");
    await expect(card.getByTestId("today-iv-bars")).toBeVisible();
    await expect(card.getByRole("link", { name: symbol })).toHaveAttribute("href", `/options/${symbol}`);
  }
  await expect(page.getByTestId("today-positions-pnl")).toHaveText("+$1,310");
  await expect(page.getByTestId("screener-row")).toHaveCount(2);
  await expect(page.getByTestId("screener-missing")).toContainText("ZZZZ");
  await expect(page.getByRole("img", { name: "IV rank 62%" })).toBeAttached();
  await expectHealthy(page, watch);
});

test("the research search and past reports", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/research": PAST_REPORTS,
  });
  await page.goto("/research");
  await expect(page.getByRole("heading", { name: "Research any ticker" })).toBeVisible();
  for (const symbol of ["ACME", "BOLT", "CRUX"]) {
    await expect(page.getByRole("main").getByRole("button", { name: new RegExp(symbol) })).toBeVisible();
  }
  await expectHealthy(page, watch);

  await page.keyboard.press("Control+K");
  await expect(page.getByRole("dialog", { name: "Ticker search" })).toBeVisible();
  await expectHealthy(page, watch);
});

test("two companies side by side", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "POST /v1/research/ACME": REPORT,
    "POST /v1/research/BOLT": PEER_REPORT,
    "GET /v1/market/*/prices": (url: URL) => prices(url.pathname.split("/")[3], range(url)),
  });
  await page.goto("/compare?a=ACME&b=BOLT");
  await expect(page.getByTestId("compare-container")).toBeVisible();
  await expect(page.getByText("Bolt Systems Inc.").first()).toBeVisible();
  for (const part of ["compare-price-chart", "compare-growth-panel"]) {
    await expect(page.getByTestId(part).first(), part).toBeVisible();
  }
  await expectHealthy(page, watch);
});

test("the lenses: the list and one lens", async ({ page }) => {
  await signIn(page);
  const watch = await mockApi(page, {
    "GET /v1/market/overview": OVERVIEW,
    "GET /v1/lens": LENSES,
    "GET /v1/lens/megacap-capex": LENS,
  });
  await page.goto("/lens");
  await expect(page.getByTestId("lens-card")).toHaveCount(2);
  await expectHealthy(page, watch);

  await page.getByTestId("lens-card").first().click();
  await expect(page.getByTestId("lens-distribution")).toBeVisible();
  await expect(page.getByTestId("lens-bars")).toBeVisible();
  await expect(page.getByTestId("lens-row")).toHaveCount(5);
  await expect(page.getByTestId("lens-excluded")).toContainText("FOXR");
  await expect(page.getByTestId("lens-narrative")).toBeVisible();
  // Both charts fit, a phone's card included: at 360 px wide they scrolled
  // there and hid the latest year until 2026-12-22.
  for (const chart of ["lens-distribution", "lens-bars"]) {
    const [scroll, client] = await page.getByTestId(chart).evaluate((box) => [box.scrollWidth, box.clientWidth]);
    expect(scroll, chart).toBeLessThanOrEqual(client);
  }
  await expectHealthy(page, watch);
});

test("the demo's list of tickers", async ({ page }) => {
  const watch = await mockApi(page, { "GET /v1/demo": DEMO_INDEX });
  await page.goto("/demo");
  await expect(page.getByTestId("demo-ticker")).toHaveCount(1);
  await expectHealthy(page, watch);
});
