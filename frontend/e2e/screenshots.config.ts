/**
 * README screenshots (`npm run screenshots`): the production build at a
 * desktop size, every API call answered by the browser tests' made-up
 * fixtures, saved to docs/images. Kept out of `npm run e2e` and CI: they
 * write files and check nothing.
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = 4174;
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: ".",
  testMatch: "readme.shots.ts",
  reporter: "list",
  use: { baseURL: ORIGIN },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    cwd: "..",
    url: ORIGIN,
    reuseExistingServer: false,
    env: { VITE_BACKEND_URL: ORIGIN },
    timeout: 240_000,
  },
});
