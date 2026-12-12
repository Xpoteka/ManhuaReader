/**
 * Runs once before the specs (playwright.config.ts: the setup project): the 0.9 database (e2e/seed.mts) was
 * upgraded on the server's first start and kept its reading place. Nothing has reset the server yet.
 */
import { expect, test as setup } from '@playwright/test';

import { App } from './pages/App';
import { api } from './support/api';

setup('reading progress from before 1.0 kept its place after the upgrade', async ({ page }) => {
  const app = new App(page);
  await expect.poll(async () => (await api('/api/library?all=true')).length).toBe(3); // the first scan (Night Garden is 18+, hidden by default)
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  expect(paged.next.progress.page).toBe(1);
  expect((await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toEqual([paged.id]);
  await app.signIn();
  await app.library.open('mine');
  await expect(app.library.tile('Paged Saga')).toBeVisible();
  await app.nav.settings('account');
  await expect(page.getByTestId('account-settings')).toContainText('Admin');
  await app.nav.settings('admin', 'library');
  await expect(page.getByTestId('library-status')).toContainText('4 series, 8 chapters');
});
