import { defineConfig, devices } from '@playwright/test';

// Ports of their own (E2E_PORT, with the stand-ins beside it) and a folder of their own (E2E_ROOT) let two
// runs go side by side: see scripts/e2e-parallel.mts.
const port = Number(process.env.E2E_PORT ?? 8788);
const scraperPort = Number(process.env.MANHUASCRAPER_PORT ?? 8787);

/**
 * End-to-end tests of the web build, served by ManhuaReader's own server, which reads a small seeded
 * library folder (e2e/seed.mts) and upgrades a 0.9 database. A stand-in ManhuaScraper answers the
 * optional extras. `npm run build:web` first. See docs/testing.md.
 *
 * e2e/upgrade.setup.ts runs first (the database as it was upgraded), then one spec per feature on a
 * desktop and a phone, each test on a server put back as it expects (e2e/support/fixtures.ts). The
 * specs share one server, so they run one at a time.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: process.env.E2E_OUTPUT ?? 'test-results',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    // a click on what never comes fails after this, not after the whole test's time
    actionTimeout: 15_000,
    // a picture of the page when a test fails (test-results/, uploaded by CI)
    screenshot: 'only-on-failure',
    // a Chromium of your own (PW_CHROMIUM=/path/to/chrome) instead of the one `npx playwright install` fetches
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'desktop', dependencies: ['setup'], use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', dependencies: ['setup'], use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node --disable-warning=ExperimentalWarning e2e/fake-scraper.mts',
      url: `http://127.0.0.1:${scraperPort}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'bash e2e/start-reader.sh',
      url: `http://127.0.0.1:${port}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
