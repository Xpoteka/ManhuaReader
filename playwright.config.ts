import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the web build, served by ManhuaReader's own server, which reads a small seeded
 * library from a real ManhuaScraper (3.0.0+, installed with pip). `npm run build:web` first.
 * See docs/development.md.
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
      command: 'bash e2e/start-reader.sh',
      url: 'http://127.0.0.1:8788/healthz',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
