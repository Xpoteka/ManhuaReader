import { expect, Page, test } from '@playwright/test';

/** ManhuaReader's own server, which also serves the web app. */
const API = 'http://localhost:8788';

let adminToken: string | null = null;

/** The ManhuaReader API, as the admin "reader" (imported from ManhuaScraper 2.x on the server's first start). */
async function api(path: string, init: { method?: string; body?: unknown } = {}) {
  if (!adminToken) {
    const res = await fetch(`${API}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'reader', password: 'reader-pass', device: 'e2e' }),
    });
    if (!res.ok) throw new Error(`login: ${res.status} ${await res.text()}`);
    adminToken = (await res.json()).token;
  }
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function signIn(page: Page, username = 'reader', password = 'reader-pass') {
  await page.goto('/');
  await expect(page.getByTestId('server')).toHaveCount(0); // the web app talks to the server it came from
  await page.getByTestId('username').fill(username);
  await page.getByTestId('password').fill(password);
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);
}

/** A place in the sidebar or bottom bar: index (Home), library, updates, settings. */
const tab = (page: Page, name: string) => page.getByTestId(`nav-${name}`);
/** Library, showing my shelf ("mine") or everything on the server ("server"). */
async function library(page: Page, scope: 'mine' | 'server') {
  await tab(page, 'library').click();
  await page.getByTestId(`scope-${scope}`).click(); // only Library has it (visited tabs stay mounted, so no page-title here)
}
/** A series tile in the Library grid. */
const tile = (page: Page, title: string) => page.getByTestId('library').getByLabel(title, { exact: true });
/** A series on the server, from Library's "Everything" (a new user's own shelf starts empty). */
async function onServer(page: Page, title: string) {
  await library(page, 'server');
  return tile(page, title);
}

// Runs first: what ManhuaScraper 2.x kept came over on the server's first start (see e2e/seed.py).
test('the account and reading progress of ManhuaScraper 2.x were imported', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'checks the first start, once');
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  expect(paged.next.progress.page).toBe(1);
  expect((await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toEqual([paged.id]);
  await signIn(page);
  await library(page, 'mine');
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await tab(page, 'settings').click();
  await expect(page.getByTestId('account-settings')).toContainText('Admin');
  await expect(page.getByTestId('scraper-settings')).toContainText('1 account(s) added (reader), 1 chapter(s) of progress');
});

test.beforeEach(async ({}, info) => {
  if (info.title.includes('were imported')) return;
  await api('/api/settings', { method: 'PUT', body: { show_adult_default: true } });
  await api('/api/me', { method: 'PUT', body: { reset_show_adult: true } });
  for (const s of await api('/api/library')) {
    await api('/api/progress', { method: 'POST', body: { series_id: s.id, read: false } });
    await api(`/api/shelf/${s.id}`, { method: 'PUT' }); // everything in My library, except where a test says otherwise
  }
});

test('a wrong password is refused with a message', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('username').fill('reader');
  await page.getByTestId('password').fill('wrong-password');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('login-error')).toContainText('Wrong user name or password');
});

test('an admin connects ManhuaScraper and adds a user in Settings', async ({ page }) => {
  for (const u of await api('/api/users')) if (u.username === 'bob') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  await signIn(page);
  await tab(page, 'settings').click();
  await page.getByTestId('scraper-test').click();
  await expect(page.getByTestId('scraper-message')).toContainText('Connected to ManhuaScraper');
  await expect(page.getByTestId('scraper-message')).toContainText('3 series');
  await expect(async () => {
    await page.getByTestId('new-user-name').fill('bob');
    await page.getByTestId('new-user-password').fill('bob-password');
    await expect(page.getByTestId('new-user-name')).toHaveValue('bob', { timeout: 500 });
  }).toPass();
  await page.getByTestId('add-user').click();
  await expect(page.getByTestId('users-message')).toContainText('bob can now sign in');
  await expect(page.getByTestId('user-bob')).toBeVisible();
  await tab(page, 'settings').click();
  await page.getByTestId('sign-out').click();
  await signIn(page, 'bob', 'bob-password');
});

test('read a webtoon chapter to the end, go on to the next, progress syncs', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Tower of Tests')).click();
  await expect(page.getByTestId('series-title')).toHaveText('Tower of Tests');
  await page.getByTestId('read-next').click(); // "Start reading Chapter 1"
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 4');
  await expect(page.getByTestId('page-0')).toBeVisible();

  // scroll to the end of the chapter
  await page.getByTestId('next-chapter').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('page-indicator-small')).toHaveText('4 / 4');
  // the end card: the chapter is read, and there is a next one (no reading-week tally since 0.7.0)
  await expect(page.getByTestId('end-card')).toContainText('Chapter 1, read');
  await expect(page.getByTestId('end-card')).toContainText('To be continued');
  await expect(page.getByTestId('week-tally')).toHaveCount(0);
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const ch2 = (await api(`/api/series/${tower.id}`)).chapter_list[1].id;
  await page.getByTestId('next-chapter').click();
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));
  await expect(page.getByTestId('page-0')).toBeVisible();

  // chapter 1 is read on the server
  await expect
    .poll(async () => (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests').read)
    .toBe(1);
  await page.getByTestId('reader-close').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 2');
});

test('paged mode: arrows, tapping the edge, and the saved page', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Paged Saga')).click();
  await page.getByTestId('read-next').click();
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 5');
  await page.getByTestId('toggle-mode').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 5');
  const box = (await page.getByTestId('paged-reader').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2); // right edge: next page
  await expect(page.getByTestId('page-indicator')).toHaveText('3 / 5');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // middle: hides the menu
  await expect(page.getByTestId('page-indicator-small')).toHaveText('3 / 5');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // and shows it again
  await page.getByTestId('reader-close').click();
  await expect(page.getByTestId('series-title')).toBeVisible(); // back on the series page before reloading
  await expect
    .poll(async () => (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga').next.progress?.page)
    .toBe(2);
  // opening again continues on page 3, still in paged mode (remembered for this series)
  await page.reload();
  await expect(page.getByTestId('read-next')).toContainText('Continue Chapter 1');
  await page.getByTestId('read-next').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('3 / 5');
});

test('mark read from the chapter menu and continue reading', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Tower of Tests')).click();
  const s = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  const detail = await api(`/api/series/${s.id}`);
  const ch2 = detail.chapter_list[1].id;
  await page.getByTestId(`chapter-menu-${ch2}`).click();
  await page.getByTestId('mark-earlier').click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 3');
  await page.getByTestId('series-back').click();
  await library(page, 'mine');
  await expect(page.getByTestId('library').getByTestId(`series-${s.id}`)).toContainText('1 unread');
});

test('mark a whole series as read, after saying yes', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Tower of Tests')).click();
  await page.getByTestId('series-menu').click();
  await page.getByTestId('mark-all-read').click();
  await page.getByTestId('confirm-cancel').click(); // no: nothing changes
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
  await expect(page.getByTestId('read-next')).toContainText('Chapter 1');
  await page.getByTestId('series-menu').click();
  await page.getByTestId('mark-all-read').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('read-again')).toBeVisible();
  await expect(page.getByTestId('series-facts')).toContainText('0 unread');
});

test('18+ series disappear when the server default hides them', async ({ page }) => {
  await signIn(page);
  await expect(await onServer(page, 'Night Garden')).toBeVisible();
  await api('/api/settings', { method: 'PUT', body: { show_adult_default: false } });
  await page.reload();
  await page.getByTestId('scope-server').click();
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(tile(page, 'Night Garden')).toHaveCount(0);
});

test('my library and the server library are separate; series can be added and removed', async ({ page }) => {
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await signIn(page);
  await library(page, 'mine');
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(tile(page, 'Paged Saga')).toHaveCount(0);

  // everything on the server, with a Seal on each tile to add it to my library
  await page.getByTestId('scope-server').click();
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await page.getByTestId(`toggle-library-${paged.id}`).click();
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);

  await page.getByTestId('scope-mine').click();
  await expect(tile(page, 'Paged Saga')).toBeVisible();

  // and out again from the series page
  await tile(page, 'Paged Saga').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/In my library/);
  await page.getByTestId('toggle-library').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/Add to library/);
  await expect(page.getByTestId('series-toast')).toHaveText('Removed from your library. Your place is kept.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).not.toContain(paged.id);
});

test('Home: rows lead to the right place, and the artwork opens all chapters', async ({ page }, info) => {
  const all = await api('/api/library');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const paged = all.find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${tower.id}`, { method: 'PUT' });
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  const ch2 = (await api(`/api/series/${tower.id}`)).chapter_list[1].id;
  await api(`/api/progress/${ch2}`, { method: 'PUT', body: { page: 1, completed: false } }); // part read, so Home has a Bookmark
  await signIn(page);
  await expect(page.getByTestId('week')).toHaveCount(0); // no reading-week tally

  // "New on your shelf" has the series in my library; "Just released" the rest of the server
  await expect(page.getByTestId('new-on-shelf')).toContainText('Tower of Tests');
  await expect(page.getByTestId('just-released')).toContainText('Paged Saga');
  await expect(page.getByTestId('just-released')).not.toContainText('Tower of Tests');
  // See more on "Just released" opens Updates on Everything
  await page.getByTestId('just-released-more').click();
  await expect(page.getByTestId('updates-server')).toHaveAttribute('aria-selected', 'true');
  // "New on your shelf": See more opens Updates on My library
  await tab(page, 'index').click();
  await page.getByTestId('new-on-shelf-more').click();
  await expect(page.getByTestId('updates-mine')).toHaveAttribute('aria-selected', 'true');

  // Home's search looks through everything, even after Library was left on My library
  await library(page, 'mine');
  await tab(page, 'index').click();
  if (info.project.name === 'desktop') {
    // right after the tab switch the field can drop a fill, so type until it holds the words
    await expect(async () => {
      await page.getByTestId('home-search').fill('Paged');
      await expect(page.getByTestId('home-search')).toHaveValue('Paged', { timeout: 500 });
    }).toPass();
    await page.getByTestId('home-search').press('Enter');
    await expect(page.getByTestId('search').first()).toHaveValue('Paged');
    await expect(tile(page, 'Paged Saga')).toBeVisible();
  } else {
    await page.getByTestId('home-search').click();
    await expect(page.getByTestId('search').first()).toBeFocused();
  }
  await expect(page.getByTestId('scope-server')).toHaveAttribute('aria-selected', 'true');

  // the Bookmark's artwork opens the series with all its chapters, the Obi the page itself
  await tab(page, 'index').click();
  await page.getByTestId('bookmark-series').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
});

test('See more opens the whole list, where a series can be added', async ({ page }) => {
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await signIn(page);
  await page.getByTestId('discover-more').click();
  await expect(page.getByTestId('more-discover')).toBeVisible();
  await expect(page.getByTestId('page-title').last()).toHaveText('Discover');
  await page.getByTestId('more-discover').getByTestId(`toggle-library-${paged.id}`).click();
  await expect(page.getByTestId('more-toast')).toHaveText('Added to your library.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);
  await page.getByTestId('more-back').click();
  await expect(page.getByTestId('home')).toBeVisible();
});

test('an empty shelf: a welcome on Home, and Library points to everything', async ({ page }) => {
  for (const s of await api('/api/library')) await api(`/api/shelf/${s.id}`, { method: 'DELETE' });
  await signIn(page);
  await expect(page.getByTestId('page-title').first()).toHaveText('Welcome');
  await expect(page.getByTestId('new-on-server')).toContainText('Tower of Tests');
  await library(page, 'mine');
  await expect(page.getByTestId('library-empty')).toContainText('Nothing on your shelf yet');
  await page.getByTestId('empty-browse').click();
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
});

test('updates list and signing out', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('nav-updates').click();
  await expect(page.getByTestId('updates')).toContainText('Tower of Tests');
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
});

// ------------------------------------------------------------------ several users

/** A fresh reader account "alice" (removed first if an earlier run left it). */
async function freshReader(allowAdult = false): Promise<number> {
  for (const u of await api('/api/users')) if (u.username === 'alice') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  return (await api('/api/users', { method: 'POST', body: { username: 'alice', password: 'alice-pass', allow_adult: allowAdult } })).id;
}

test('a second user: own account, 18+ only when allowed, own password', async ({ page }) => {
  const id = await freshReader();
  await signIn(page, 'alice', 'alice-pass');
  await expect(await onServer(page, 'Tower of Tests')).toBeVisible();
  await expect(tile(page, 'Night Garden')).toHaveCount(0); // 18+ not allowed, though the server default shows it
  await tab(page, 'settings').click();
  await expect(page.getByTestId('account-name')).toHaveText('alice');
  await expect(page.getByTestId('account-settings')).toContainText('Reader');
  await expect(page.getByTestId('account-settings')).toContainText('An admin can allow them');

  // allowed now: alice chooses to hide them anyway, then follows the server default again
  await api(`/api/users/${id}`, { method: 'PUT', body: { allow_adult: true } });
  await page.reload();
  await page.getByTestId('adult-hide').click();
  await expect(page.getByTestId('account-settings')).toContainText('Hidden now');
  await expect(await onServer(page, 'Tower of Tests')).toBeVisible();
  await expect(tile(page, 'Night Garden')).toHaveCount(0);
  await tab(page, 'settings').click();
  await page.getByTestId('adult-server').click();
  await expect(page.getByTestId('account-settings')).toContainText('Shown now');
  await expect(await onServer(page, 'Night Garden')).toBeVisible();

  // a new password keeps this device signed in
  await tab(page, 'settings').click();
  // the screen may still settle right after switching tabs: fill until the fields keep their text
  await expect(async () => {
    await page.getByTestId('current-password').fill('alice-pass');
    await page.getByTestId('new-password').fill('alice-new-pass');
    await page.getByTestId('confirm-password').fill('alice-new-pass');
    await expect(page.getByTestId('current-password')).toHaveValue('alice-pass', { timeout: 500 });
  }).toPass();
  await page.getByTestId('change-password').click();
  await expect(page.getByTestId('account-message')).toContainText('Password changed');
  await expect(await onServer(page, 'Tower of Tests')).toBeVisible();
  await tab(page, 'settings').click();
  await page.getByTestId('sign-out').click();
  await signIn(page, 'alice', 'alice-new-pass');
});

test("each user's reading progress is their own", async ({ page }) => {
  await freshReader();
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // the admin read it all
  await signIn(page, 'alice', 'alice-pass');
  await expect(page.getByTestId('page-title').first()).toHaveText('Welcome'); // her own shelf, not the admin's
  await (await onServer(page, 'Tower of Tests')).click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 1'); // alice starts at the beginning
});
