/** Privacy (1.35.0): every reader finds what is kept and sent in Settings › Privacy. */
import { expect, test } from './support/fixtures';
import { freshReader } from './support/api';

test('a reader opens Settings › Privacy and reads what is kept, where, and who sees it', async ({ page, app }) => {
  await freshReader();
  await app.signIn('alice', 'alice-pass');
  await app.nav.settings('privacy');
  await expect(page.getByTestId('settings-page-title').first()).toHaveText('Privacy');
  await expect(page.getByTestId('privacy-server')).toContainText('salted hash');
  await expect(page.getByTestId('privacy-sites')).toContainText('AniList, MangaUpdates and MangaDex');
  await expect(page.getByTestId('privacy-remove')).toContainText('ask the server’s admin');
});
