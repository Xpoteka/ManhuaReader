/** Your taste (1.44.0): Settings says what the app picked up from this reader's reading, and from which series. */
import { api, freshReader } from './support/api';
import { expect, test } from './support/fixtures';

test('a genre read shows as a panel, says which series it comes from, and opens it', async ({ page, app }) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  const { chapter_list } = await api(`/api/series/${tower.id}`);
  await api(`/api/progress/${chapter_list[0].id}`, { method: 'PUT', body: { page: 3, completed: true } });
  await app.signIn();
  await app.nav.settings('taste');
  await expect(page.getByTestId('settings-page-title').last()).toHaveText('Your taste');
  await expect(page.getByTestId('settings-page-title-line').last()).toContainText('the most');
  await page.getByTestId('taste-g:fantasy').click();
  const source = page.getByTestId(`taste-source-series-${tower.id}`);
  await expect(source).toContainText('Last read');
  await source.click();
  await expect(page).toHaveURL(new RegExp(`/series/${tower.id}$`));
});

test('someone who has read nothing is told how the page fills in', async ({ page, app }) => {
  await freshReader();
  await app.signIn('alice', 'alice-pass');
  await app.nav.settings('taste');
  await expect(page.getByTestId('taste-empty')).toContainText('Nothing to show yet');
  await page.getByTestId('settings-taste-privacy').click();
  await expect(page.getByTestId('settings-page-title').last()).toHaveText('Privacy');
});
