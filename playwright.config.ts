import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the web build, served by ManhuaReader's own server, which reads a small seeded
 * library folder (e2e/seed.ts) and upgrades a 0.9 database. A stand-in ManhuaScraper answers the
 * optional extras. `npm run build:web` first. See docs/development.md.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  use: { baseURL: 'http://localhost:8788', trace: 'off' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node --disable-warning=ExperimentalWarning e2e/fake-scraper.mts',
      url: 'http://127.0.0.1:8787/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'bash e2e/start-reader.sh',
      url: 'http://127.0.0.1:8788/healthz',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
