/** Settings for admins: the optional ManhuaScraper, users, list sites, library and book folders. */
import { expect, test } from './support/fixtures';
import { API, api } from './support/api';

test('an admin checks the optional ManhuaScraper and adds a user in Settings', async ({ page, app }) => {
  for (const u of await api('/api/users')) if (u.username === 'bob') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  await app.signIn();
  await app.nav.settings('admin', 'scraper');
  await page.getByTestId('scraper-test').click();
  await expect(page.getByTestId('scraper-message')).toContainText('Connected to ManhuaScraper 4.0.0');
  await app.nav.settings('admin', 'users');
  await expect(async () => {
    await page.getByTestId('new-user-name').fill('bob');
    await page.getByTestId('new-user-password').fill('bob-password');
    await expect(page.getByTestId('new-user-name')).toHaveValue('bob', { timeout: 500 });
  }).toPass();
  await page.getByTestId('add-user').click();
  await expect(page.getByTestId('users-message')).toContainText('bob can now sign in');
  await expect(page.getByTestId('user-bob')).toBeVisible();
  await app.nav.settings('account');
  await page.getByTestId('sign-out').click();
  await app.signIn('bob', 'bob-password');
});

test('lists: an admin sets up AniList, readers see where to link it, and a series can be rated', async ({ page, app }) => {
  await api('/api/settings', { method: 'PUT', body: { anilist_client_id: '', mal_client_id: '', anilist_redirect_url: '', mal_redirect_url: '' } });
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api(`/api/series/${tower.id}/rating`, { method: 'PUT', body: { score: null } });
  await app.signIn();
  await app.nav.settings('lists');
  // Nothing set up yet: readers are told an admin does it first
  await expect(page.getByTestId('lists-settings')).toContainText('An admin sets this up first');
  await app.nav.settings('admin', 'list-sites');
  await expect(page.getByTestId('redirect-anilist')).toHaveText(`${API}/api/lists/anilist/callback`);
  await expect(async () => {
    await page.getByTestId('anilist-client-id').fill('12345');
    await page.getByTestId('anilist-client-secret').fill('secret-from-anilist');
    await expect(page.getByTestId('anilist-client-id')).toHaveValue('12345', { timeout: 500 });
  }).toPass();
  await page.getByTestId('list-sites-save').click();
  await expect(page.getByTestId('list-sites-message')).toContainText('Saved');
  await expect(page.getByTestId('anilist-client-secret')).toHaveAttribute('placeholder', /Secret set/);
  expect((await api('/api/settings')).lists.anilist.ready).toBe(true);
  // The reader's own Lists card now offers AniList (signing in happens on anilist.co)
  await app.nav.settings('lists');
  await expect(page.getByTestId('list-anilist-status')).toHaveText('Not linked');
  await expect(page.getByTestId('list-anilist-link')).toBeEnabled();
  await expect(page.getByTestId('list-mal-status')).toHaveText('Not set up on this server yet');
  await expect(page.getByTestId('list-anilist-have-code')).toHaveCount(0); // the site comes back here by itself

  // A server AniList can't send readers back to: AniList's copy-the-code page, and a box to paste into
  await app.nav.settings('admin', 'list-sites');
  await page.getByTestId('anilist-use-pin').click();
  await expect(page.getByTestId('anilist-redirect')).toHaveValue('https://anilist.co/api/v2/oauth/pin');
  await page.getByTestId('list-sites-save').click();
  await expect(page.getByTestId('list-sites-message')).toContainText('Saved');
  await expect(page.getByTestId('redirect-anilist')).toHaveText('https://anilist.co/api/v2/oauth/pin');
  await app.nav.settings('lists');
  await page.getByTestId('list-anilist-have-code').click();
  await page.getByTestId('list-anilist-paste-input').fill('https://anilist.co/api/v2/oauth/pin?error=access_denied');
  await page.getByTestId('list-anilist-finish').click();
  await expect(page.getByTestId('lists-message')).toContainText("You didn't allow ManhuaReader on AniList");
  await api('/api/settings', { method: 'PUT', body: { anilist_redirect_url: '' } });

  // Rating a series, out of 10, on its About tab
  await page.goto(`/series/${tower.id}`);
  await page.getByTestId('tab-about').click();
  await expect(page.getByTestId('my-rating')).toHaveText('Not rated');
  await page.getByTestId('rate-8').click();
  await expect(page.getByTestId('my-rating')).toHaveText('8 out of 10');
  await expect.poll(async () => (await api(`/api/series/${tower.id}`)).my_rating).toBe(80);
  await page.reload();
  await page.getByTestId('tab-about').click();
  await expect(page.getByTestId('my-rating')).toHaveText('8 out of 10');
  await page.getByTestId('clear-rating').click();
  await expect(page.getByTestId('my-rating')).toHaveText('Not rated');
  await api('/api/settings', { method: 'PUT', body: { anilist_client_id: '' } });
});

test('libraries: an admin browses the mounted folders to add one', async ({ page, app }) => {
  await app.signIn();
  await app.nav.settings('admin', 'library');
  await page.getByTestId('library-new').click();
  const picker = page.getByTestId('folder-picker');
  await expect(picker).toContainText('Folders ManhuaReader can see');
  // the seeded library is a place, marked as a library; open it and go into a series folder
  const lib = picker.locator('[data-testid^="folder-/"]').filter({ hasText: '/library' });
  await expect(lib).toContainText('Manhua library');
  await lib.click();
  await expect(page.getByTestId('folder-path')).toHaveText(/\/library$/);
  await expect(picker).toContainText('This folder is already a library.');
  await page.getByTestId('folder-Paged Saga').click();
  await expect(page.getByTestId('folder-path')).toHaveText(/\/library\/Paged Saga$/);
  await expect(page.getByTestId('folder-overlap')).toContainText('would show twice');
  await expect(page.getByTestId('folder-add')).toBeVisible();
  await page.getByTestId('folder-up').click();
  await page.getByTestId('folder-up').click();
  await expect(picker).toContainText('Folders ManhuaReader can see');
  // a NAS folder that isn't mounted: the answer says how to mount it
  await page.getByTestId('library-path').fill('/mnt/HDDs/Media/manga-latest');
  await page.getByTestId('library-add').click();
  await expect(page.getByTestId('library-message')).toContainText('only sees the folders mounted into it');
  await expect(page.getByTestId('library-message')).toContainText('/mnt/HDDs/Media/manga-latest:/manga-latest:ro');
  await page.getByTestId('library-pick-close').click();
  await expect(picker).toHaveCount(0);
});

test('books: an admin sees book folders and the optional Chaptarr page', async ({ page, app }) => {
  await app.signIn();
  await app.nav.settings('admin', 'library');
  await expect(page.getByTestId('library-settings')).toContainText('Books and audiobooks');
  await expect(page.getByTestId('books-status')).toContainText('audiobook');
  await page.getByTestId('library-new').click();
  await expect(page.getByTestId('folder-picker')).toBeVisible();
  await page.getByTestId('library-kind-books').click();
  await expect(page.getByTestId('library-path')).toHaveAttribute('placeholder', /books/);
  await app.nav.settings('admin', 'chaptarr');
  await expect(page.getByTestId('chaptarr-settings')).toBeVisible();
  await expect(page.getByTestId('chaptarr-test')).toBeDisabled();
});

test('double series: an admin sees why two look like one, merges them after a question, and takes it back', async ({ page, app }) => {
  const [a, b] = (await api('/api/library')) as { id: number; title: string }[];
  const about = (s: { id: number; title: string }, chapters: number) => ({ ...s, cover: '', poster: null, type: null, year: null, folder: `/library/${s.title}`, chapters, first: 1, last: chapters, readers: 1, added_at: '2026-12-01T00:00:00Z' });
  const group = { keep: a.id, reasons: [{ kind: 'site', site: 'AniList', id: '5' }], series: [about(a, 9), about(b, 4)] };
  const asked: unknown[] = [];
  await page.route('**/api/admin/doubles', (r) => r.fulfill({ json: { groups: [group], merged: [] } }));
  await page.route('**/api/admin/doubles/merge', (r) => {
    asked.push(r.request().postDataJSON());
    return r.fulfill({ json: { groups: [], merged: [{ series_id: a.id, title: a.title, folder: `/library/${a.title}`, into_id: b.id, into_title: b.title, merged_at: '2026-12-28T00:00:00Z' }] } });
  });
  await page.route(`**/api/admin/doubles/${a.id}`, (r) => {
    asked.push(r.request().method());
    return r.fulfill({ json: { groups: [group], merged: [] } });
  });
  await app.signIn();
  await app.nav.settings('admin', 'library');
  const card = page.getByTestId('doubles');
  await expect(card).toContainText('1 title looks like it is here more than once');
  await expect(card).toContainText('Why: the same page on AniList.');
  // the one with the most chapters is marked; the admin prefers the other
  await expect(page.getByTestId(`double-keep-${a.id}`)).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId(`double-keep-${b.id}`).click();
  await page.getByTestId(`double-merge-${a.id}`).click();
  await expect(page.getByText('No file is moved or deleted')).toBeVisible();
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(card).toContainText(`${a.title} is part of ${b.title}`);
  expect(asked).toEqual([{ from: a.id, into: b.id }]);
  await page.getByTestId(`double-undo-${a.id}`).click();
  await expect(page.getByTestId(`double-${a.id}`)).toBeVisible();
  expect(asked[1]).toBe('DELETE');
});

test('library settings: a switch waits for the server instead of showing a guess (1.51.1)', async ({ page, app }) => {
  const was = await api('/api/settings');
  await api('/api/settings', { method: 'PUT', body: { show_adult_default: true, metadata: false } });
  try {
    let answer = () => {};
    const held = new Promise<void>((r) => (answer = r));
    let folders = () => {};
    const heldFolders = new Promise<void>((r) => (folders = r));
    await page.route('**/api/settings', async (route) => {
      if (route.request().method() === 'GET') await held;
      await route.continue();
    });
    await page.route(/\/api\/admin\/(library|matches)$/, async (route) => {
      await heldFolders;
      await route.continue();
    });
    await app.signIn();
    await app.nav.settings('admin', 'library');
    const card = page.getByTestId('library-settings');
    await expect(card).toContainText('Show 18+ series by default');
    await expect(page.getByTestId('adult-default')).toHaveCount(0);
    await expect(page.getByTestId('metadata-switch')).toHaveCount(0);
    await expect(card).not.toContainText('Every series found its details');
    await expect(page.getByTestId('library-loading')).toBeVisible();

    // the settings don't wait for the folders, which take seconds on a big library
    answer();
    await expect(page.getByTestId('adult-default')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('metadata-switch')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('library-loading')).toBeVisible();
    folders();
    await expect(page.getByTestId('library-loading')).toHaveCount(0);
    await expect(page.getByTestId('library-status')).toContainText('4 series');
  } finally {
    await api('/api/settings', { method: 'PUT', body: { show_adult_default: was.show_adult_default, metadata: was.metadata } });
  }
});
