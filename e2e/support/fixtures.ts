/**
 * The `test` every spec imports: Playwright's, with the app as a page object (`app`) and the seeded
 * server put back before each test (`resetState`), so the specs can run in any order.
 */
import { test as base } from '@playwright/test';

import { App } from '../pages/App';
import { resetState } from './api';

export const test = base.extend<{ app: App; cleanServer: void }>({
  cleanServer: [
    async ({}, use) => {
      await resetState();
      await use();
    },
    { auto: true },
  ],
  app: async ({ page }, use) => {
    await use(new App(page));
  },
});

export { expect, type Page, type TestInfo } from '@playwright/test';
export { App };
