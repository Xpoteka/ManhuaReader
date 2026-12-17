/** Languages: the browser's by default, Settings › Language, kept on the account. */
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
  await expect(page.getByTestId('settings-page-title')).toHaveText('Sprache'); // the app draws again, on the same page
  await expect(page.getByTestId('language-cover')).toHaveCount(0); // under a cover that is gone again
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
