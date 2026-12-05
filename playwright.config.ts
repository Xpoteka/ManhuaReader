import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the web build against a real ManhuaScraper (2.1.0+, installed with pip) that
 * serves a small seeded library. `npm run build:web` first. See docs/development.md.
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
      command: 'bash e2e/start-scraper.sh',
      url: 'http://127.0.0.1:8787/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node e2e/serve.mjs 8788 dist http://localhost:8787',
      url: 'http://localhost:8788/config.json',
      reuseExistingServer: false,
    },
  ],
});
