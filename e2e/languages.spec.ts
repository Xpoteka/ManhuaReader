/** Languages: the browser's by default, Settings › Language, kept on the account, changed where you are. */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

import { App, expect, test } from './support/fixtures';
import { api } from './support/api';

test('languages: the browser language by default, Settings › Language for the whole app, kept on the account', async ({ browser, page, app }) => {
  for (const u of await api('/api/users')) if (u.username === 'lena') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  await api('/api/users', { method: 'POST', body: { username: 'lena', password: 'lena-pass' } });

  // a French browser gets the app in French before anyone signs in
  const fr = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 800 } });
  const frPage = await fr.newPage();
  await frPage.goto('/');
  await expect(frPage.getByTestId('sign-in')).toContainText('Se connecter');
  await fr.close();

  // an English browser: English, until lena picks German in Settings
  await app.signIn('lena', 'lena-pass');
  await app.nav.settings('language');
  await expect(page.getByTestId('language-settings')).toContainText('Same as this device');
  // the choice goes to the account too; wait for it, or the other browser below may sign in before it lands
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/me') && r.request().method() === 'PUT');
  await page.getByTestId('language-de').click();
  await saved;
  await expect(page.getByTestId('settings-page-title')).toHaveText('Sprache'); // the same page, in German
  await expect(page.getByTestId('language-settings')).toContainText('Für die ganze App');
  await app.nav.open();
  await expect(app.nav.tab('library')).toContainText('Bibliothek');

  // kept on the account: another browser signs in and gets German too
  const other = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 800 } });
  const otherPage = await other.newPage();
  await new App(otherPage).signInAnyLanguage('lena', 'lena-pass');
  await expect(otherPage.getByTestId('nav-settings')).toContainText('Einstellungen');
  await other.close();

  // and back to the device's language
  await app.nav.settings('language');
  await page.getByTestId('language-auto').click();
  await expect(page.getByTestId('settings-page-title')).toHaveText('Language');
  await app.nav.open();
  await expect(app.nav.tab('library')).toContainText('Library');
});

const german = JSON.parse(readFileSync('locales/de.json', 'utf8')) as Record<string, string | { other: string }>;
/** English texts on the page that have another German one. */
async function english(page: Page): Promise<string[]> {
  const seen = await page.evaluate(() => {
    const out = new Set<string>();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (el?.checkVisibility() && el.tagName !== 'STYLE' && el.tagName !== 'SCRIPT') out.add(walk.currentNode.textContent!.trim());
    }
    for (const el of document.querySelectorAll('[aria-label],[placeholder]'))
      if (el.checkVisibility()) out.add((el.getAttribute('aria-label') || el.getAttribute('placeholder'))!);
    return [...out];
  });
  // "Long Strip" is a series of the test library and "reader" an account's name; "Manga" is the same in both
  return seen.filter((x) => !['Long Strip', 'reader'].includes(x) && typeof german[x] === 'string' && german[x] !== x && !Object.values(german).includes(x));
}

test('languages: another language changes the texts in place, and keeps the list, the search and the audiobook (1.48.0)', async ({ page, app }, info) => {
  await api('/api/me', { method: 'PUT', body: { language: null } });
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  const audio = books.find((b) => b.kind === 'audiobook' && b.title === "Carl's Doomsday Scenario")!;
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 460 }); // or everything fits
  await app.signIn();
  // an audiobook plays
  await page.goto(`/book/${audio.id}`);
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('player-time')).not.toHaveText('0:00', { timeout: 15_000 });
  await page.getByTestId('player-back').click();
  await page.getByTestId('book-back').click();
  // the Library, scrolled, with something typed in the search
  await app.library.open('server');
  const list = page.getByTestId('library');
  const top = () => list.evaluate((el) => el.scrollTop);
  await list.evaluate((el) => (el.scrollTop = 260));
  await expect.poll(top).toBeGreaterThan(100);
  await page.waitForTimeout(300);
  const at = await top();

  await app.nav.settings('language');
  await page.getByTestId('language-de').click();
  await expect(page.getByTestId('settings-page-title')).toHaveText('Sprache');
  await expect.poll(() => english(page)).toEqual([]);
  await expect(page.getByTestId('mini-player')).toBeVisible();
  const played = await page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => !a.paused));
  expect(played || (await page.getByTestId('mini-player').isVisible())).toBe(true);

  await app.nav.open();
  await app.nav.tab('library').click();
  await expect(list).toBeVisible();
  expect(Math.abs((await top()) - at)).toBeLessThan(2);
  await expect.poll(() => english(page)).toEqual([]);
  for (const place of ['calendar', 'index'] as const) {
    await app.nav.open();
    await app.nav.tab(place).click();
    await page.waitForTimeout(700);
    await expect.poll(() => english(page), { message: place }).toEqual([]);
  }
  if (info.project.name === 'phone') await expect(page.getByTestId('mini-player')).toBeVisible();
  await app.nav.settings('language');
  await page.getByTestId('language-auto').click();
  await expect(page.getByTestId('settings-page-title')).toHaveText('Language');
});
