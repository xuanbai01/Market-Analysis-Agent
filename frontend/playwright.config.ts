/**
 * Browser tests (`npm run e2e`): the production build, served by `vite
 * preview`, in Chromium at a desktop and a phone size. The build's API
 * address is the preview server itself, and every `/v1/...` call it makes is
 * answered by the test from made-up fixtures (`e2e/mock-api.ts`), so nothing
 * reaches a real backend and no real data is involved.
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
export const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: ORIGIN, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    // Built here so the API address is the preview server's own: no CORS to fake.
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: ORIGIN,
    reuseExistingServer: false,
    env: { VITE_BACKEND_URL: ORIGIN },
    timeout: 240_000,
  },
});
