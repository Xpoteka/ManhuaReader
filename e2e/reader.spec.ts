import { createHmac } from 'node:crypto';

import { expect, Page, test, TestInfo } from '@playwright/test';

/** ManhuaReader's own server, which also serves the web app. */
const API = 'http://localhost:8788';

let adminToken: string | null = null;

/** The ManhuaReader API, as the admin "reader" (from the 0.9 database e2e/seed.mts makes). */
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

/** A place in the sidebar or bottom bar: index (Home), library, calendar, settings. */
const tab = (page: Page, name: string) => page.getByTestId(`nav-${name}`);
/** A settings page: Settings, then the subject (account, reading, lists, admin ...), and below Admin its page (library, scraper, list-sites, users). */
async function settings(page: Page, key: string, adminPage?: string) {
  await tab(page, 'settings').click();
  await tab(page, 'settings').click(); // Settings keeps its last page; a second press goes back to its menu
  await page.getByTestId(`settings-${key}`).click();
  if (adminPage) await page.getByTestId(`settings-${adminPage}`).click();
}
/** In the Library's Filter sheet (1.8.0): My library ("mine") or everything on the server ("server"). */
async function pickScope(page: Page, scope: 'mine' | 'server') {
  await page.getByTestId('filters').click();
  await page.getByTestId(`scope-${scope}`).click();
  await page.getByTestId('filters-done').click();
}
/**
 * Turns the filters off again. Wide screens show each filter that is on as a chip beside the toolbar: `chip`
 * turns its own off. Phones show no chips (1.15.0, no room): there the Filter button counts what is on, the
 * sheet says which (`row`: a filter's row on the sheet's first page and what it shows), and Clear all turns
 * all of them off.
 */
async function filterOff(page: Page, info: TestInfo, chip: string, row?: { page: string; value: string }) {
  if (info.project.name === 'desktop') return page.getByTestId(`active-${chip}`).click();
  await expect(page.getByTestId('active-filters')).toHaveCount(0);
  await expect(page.getByTestId('filters')).toContainText(/Filter, \d/);
  await page.getByTestId('filters').click();
  if (row) await expect(page.getByTestId(`filter-row-${row.page}`)).toContainText(row.value);
  await page.getByTestId('filters-clear').click();
  await page.getByTestId('filters-done').click();
}
/** Library, showing my shelf ("mine") or everything on the server ("server"). */
async function library(page: Page, scope: 'mine' | 'server') {
  await tab(page, 'library').click();
  await pickScope(page, scope);
}
/** The line under the Library's title: "My library, …" or "Everything on …". */
const libraryLine = (page: Page) => page.getByTestId('library').getByTestId('page-title-line');
/** A series tile in the Library grid. */
const tile = (page: Page, title: string) => page.getByTestId('library').getByLabel(title, { exact: true });
/** A series on the server, from Library's "Everything" (a new user's own shelf starts empty). */
async function onServer(page: Page, title: string) {
  await library(page, 'server');
  return tile(page, title);
}

// Runs first: the 0.9 database was upgraded on the server's first start and kept its place (see e2e/seed.mts).
test('reading progress from before 1.0 kept its place after the upgrade', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'checks the first start, once');
  await expect.poll(async () => (await api('/api/library?all=true')).length).toBe(3); // the first scan (Night Garden is 18+, hidden by default)
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  expect(paged.next.progress.page).toBe(1);
  expect((await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toEqual([paged.id]);
  await signIn(page);
  await library(page, 'mine');
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await settings(page, 'account');
  await expect(page.getByTestId('account-settings')).toContainText('Admin');
  await settings(page, 'admin', 'library');
  await expect(page.getByTestId('library-status')).toContainText('4 series, 8 chapters');
});

test.beforeEach(async ({}, info) => {
  if (info.title.includes('after the upgrade')) return;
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

test('an admin checks the optional ManhuaScraper and adds a user in Settings', async ({ page }) => {
  for (const u of await api('/api/users')) if (u.username === 'bob') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  await signIn(page);
  await settings(page, 'admin', 'scraper');
  await page.getByTestId('scraper-test').click();
  await expect(page.getByTestId('scraper-message')).toContainText('Connected to ManhuaScraper 4.0.0');
  await settings(page, 'admin', 'users');
  await expect(async () => {
    await page.getByTestId('new-user-name').fill('bob');
    await page.getByTestId('new-user-password').fill('bob-password');
    await expect(page.getByTestId('new-user-name')).toHaveValue('bob', { timeout: 500 });
  }).toPass();
  await page.getByTestId('add-user').click();
  await expect(page.getByTestId('users-message')).toContainText('bob can now sign in');
  await expect(page.getByTestId('user-bob')).toBeVisible();
  await settings(page, 'account');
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
  await expect(async () => {
    await page.getByTestId('vertical-reader').evaluate((el) => (el.scrollTop += 700));
    await expect(page.getByTestId('next-chapter').first()).toBeAttached({ timeout: 300 });
  }).toPass();
  await page.getByTestId('next-chapter').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('page-indicator-small')).toHaveText('4 / 4');
  // the end card: the chapter is read, and there is a next one (no reading-week tally since 0.7.0)
  const end = page.getByTestId('end-card').first();
  await expect(end).toContainText('Chapter 1, read');
  await expect(end).toContainText('To be continued');
  await expect(page.getByTestId('week-tally')).toHaveCount(0);
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const ch2 = (await api(`/api/series/${tower.id}`)).chapter_list[1].id;
  // the next chapter is already below the card: Next jumps to it, in the same strip
  await page.getByTestId('next-chapter').first().click();
  await expect(page.getByTestId('page-1-0')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));

  // chapter 1 is read on the server
  await expect.poll(async () => (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests').read).toBe(1);
  await page.getByTestId('page-1-0').click(); // the menu
  await page.getByTestId('reader-close').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 2');
});

test('a series page: the bar stays off the banner, chapters first, the rest under About', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Tower of Tests')).click();
  await expect(page.getByTestId('series-title')).toHaveText('Tower of Tests');
  // Back and the menu sit in their own bar, above the artwork
  const back = await page.getByTestId('series-back').boundingBox();
  const header = await page.getByTestId('series-header').boundingBox();
  expect(back!.y + back!.height).toBeLessThanOrEqual(header!.y);
  // the chapters come first; About holds the rest
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const first = (await api(`/api/series/${tower.id}`)).chapter_list[0].id;
  await expect(page.getByTestId(`chapter-${first}`)).toBeVisible();
  await expect(page.getByTestId('series-about')).toHaveCount(0);
  await page.getByTestId('tab-about').click();
  await expect(page.getByTestId('series-about')).toBeVisible();
  await expect(page.getByTestId(`chapter-${first}`)).toHaveCount(0);
  await expect(page.getByTestId('sort-chapters')).toHaveCount(0);
  await page.getByTestId('tab-chapters').click();
  await expect(page.getByTestId(`chapter-${first}`)).toBeVisible();
});

test('About: details on every screen, tags open the Library, people have pages with their works', async ({ page }, info) => {
  await signIn(page);
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const writer = (await api(`/api/series/${tower.id}`)).credits.find((c: { name: string }) => c.name === 'Writer A');
  await page.goto(`/series/${tower.id}`);
  await page.getByTestId('tab-about').click();
  // Details: who wrote and drew it (from ComicInfo.xml here), with their names showing on phones too
  const details = page.getByTestId('series-details');
  await details.scrollIntoViewIfNeeded();
  await expect(details).toContainText('Author');
  const name = page.getByTestId(`fact-person-${writer.id}`);
  await expect(name).toHaveText('Writer A');
  expect((await name.boundingBox())!.height).toBeGreaterThan(10);
  // a tag (a genre here) opens everything with it
  await page.getByTestId('tag-Action').click();
  await expect(page.getByTestId('filters')).toContainText('Filter, 1');
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await expect(tile(page, 'Long Strip')).toHaveCount(0);
  await filterOff(page, info, 'tag-Action', { page: 'tags', value: 'Action' }); // off again
  await expect(tile(page, 'Long Strip')).toBeVisible();
  // the writer's page: their works on this server, oldest first, each opening its series
  await page.goto(`/series/${tower.id}`);
  // (1.13.0: the pages of the people named in About are fetched while it is read, so a tap opens one that is already there)
  const ahead = page.waitForResponse((r) => r.url().includes(`/api/people/${writer.id}?wait=0&ahead=1`) && r.ok());
  await page.getByTestId('tab-about').click();
  await ahead;
  let asked = 0;
  page.on('request', (r) => {
    if (r.url().includes(`/api/people/${writer.id}?`)) asked++;
  });
  await page.getByTestId(`fact-person-${writer.id}`).click();
  await expect(page.getByTestId('person-name')).toHaveText('Writer A');
  await expect(page.getByTestId('person-opening')).toHaveCount(0);
  expect(asked).toBeLessThanOrEqual(1); // the page checks once behind itself; the touch asked for nothing new
  await expect(page.getByTestId('person-career')).toContainText('works');
  await expect(page.getByTestId(`work-series-${tower.id}`)).toBeVisible();
  const paged = (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga');
  await page.getByTestId(`work-series-${paged.id}`).click();
  await expect(page.getByTestId('series-title').last()).toHaveText('Paged Saga');
  // everyone, by role
  await page.goto('/people');
  await expect(page.getByTestId('people-count')).toContainText('people');
  await page.getByTestId('people-role-artist').click();
  await expect(page.getByTestId('people')).toContainText('Artist B');
  await expect(page.getByTestId('people')).not.toContainText('Writer A');
  await page.getByTestId('people-role-all').click();
  await page.getByTestId('people-search').fill('writer');
  await expect(page.getByTestId(`person-${writer.id}`)).toBeVisible();
  await expect(page.getByTestId('people')).not.toContainText('Artist B');
});

/** The vertical strip's scroll position. */
const stripY = (page: Page) => page.getByTestId('vertical-reader').evaluate((el) => Math.round(el.scrollTop));

test('vertical mode: the exact place is kept, the edges do not turn, and scrolling goes on into the next chapter', async ({ page }) => {
  await signIn(page);
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const [ch1, ch2] = (await api(`/api/series/${tower.id}`)).chapter_list.map((c: { id: number }) => c.id);
  await page.goto(`/read/${ch1}`);
  await expect(page.getByTestId('page-0')).toBeVisible();
  // somewhere in the middle of the second page
  const { y, pageHeight } = await page.getByTestId('vertical-reader').evaluate((el) => {
    const h = (el.querySelector('[data-testid=page-0]') as HTMLElement).getBoundingClientRect().height;
    el.scrollTop = Math.round(h * 1.37);
    return { y: el.scrollTop, pageHeight: h };
  });
  await expect(page.getByTestId('page-indicator-small')).toHaveText('2 / 4');
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.offset).toBeCloseTo(0.37, 2);
  expect((await api(`/api/chapters/${ch1}`)).progress.page).toBe(1);
  // tapping the right edge only shows the menu: scrolling turns pages here
  const box = (await page.getByTestId('vertical-reader').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.95, box.y + box.height / 2);
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 4');
  expect(await stripY(page)).toBe(y);
  // opening the chapter again puts the same line at the top
  await page.reload();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect.poll(() => stripY(page)).toBe(y);
  // and scrolling on reaches the next chapter, which takes over the address and the progress
  await page.getByTestId('vertical-reader').evaluate((el, h) => (el.scrollTop += h * 4), pageHeight);
  await expect(page.getByTestId('page-1-0')).toBeVisible();
  await page.getByTestId('vertical-reader').evaluate((el, h) => (el.scrollTop += h), pageHeight);
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));
  await expect(page.getByTestId('page-indicator-small')).toHaveText(/^\d \/ 4$/);
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.completed).toBe(true);
  await expect.poll(async () => (await api(`/api/chapters/${ch2}`)).progress?.page ?? -1).toBeGreaterThanOrEqual(0);
});

test('paged mode: a long page scrolls inside before turning, and opens where it was left', async ({ page }) => {
  await signIn(page);
  const strip = (await api('/api/library')).find((s: { title: string }) => s.title === 'Long Strip');
  const ch1 = (await api(`/api/series/${strip.id}`)).chapter_list[0].id;
  await page.goto(`/read/${ch1}`);
  await page.getByTestId('toggle-mode').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  const inner = () =>
    page.getByTestId('paged-current').evaluate((el) => {
      const sc = [...el.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 5 && getComputedStyle(d).overflowY !== 'visible');
      return sc ? Math.round(sc.scrollTop) : -1;
    });
  expect(await inner()).toBe(0);
  await page.keyboard.press('ArrowRight'); // scrolls down the long page, the page stays
  await expect.poll(inner).toBeGreaterThan(100);
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 3');
  const y = await inner();
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.offset ?? 0).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect.poll(inner).toBe(y);
  for (let i = 0; i < 12 && (await page.getByTestId('page-indicator').textContent()) === '1 / 3'; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 3');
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
  await expect.poll(async () => (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga').next.progress?.page).toBe(2);
  // opening again continues on page 3, still in paged mode (remembered for this series)
  await page.reload();
  await expect(page.getByTestId('read-next')).toContainText('Continue Chapter 1');
  await page.getByTestId('read-next').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('3 / 5');
});

test('paged mode: the window changing size never moves the page; after the end card comes the next chapter', async ({ page }, info) => {
  await signIn(page);
  const saga = (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga');
  const [ch1, ch2] = (await api(`/api/series/${saga.id}`)).chapter_list.map((c: { id: number }) => c.id);
  await page.goto(`/read/${ch1}`);
  await page.getByTestId('toggle-mode').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  const box = (await page.getByTestId('paged-reader').boundingBox())!;
  if (info.project.name === 'phone') {
    // a swipe to the left turns the page; a short or up-and-down one does not
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (dx: number, dy: number) => {
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await swipe(-200, 0);
    await expect(page.getByTestId('page-1')).toBeVisible();
    await swipe(-20, 0);
    await swipe(0, -250);
    await page.waitForTimeout(400);
    await expect(page.getByTestId('paged-current').getByTestId('page-1')).toBeVisible();
  } else {
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.getByTestId('page-indicator-small').or(page.getByTestId('page-indicator'))).toHaveText('2 / 5');
  // an address bar or status bar coming and going changes the height: the page stays
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height - 100 });
  await page.setViewportSize(size);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('paged-current').getByTestId('page-1')).toBeVisible();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('end-slot-0')).toBeVisible(); // the end card, as its own page
  await expect(page.getByTestId('end-card')).toContainText('Chapter 1, read');
  await expect(page).toHaveURL(new RegExp(`/read/${ch1}$`)); // still in chapter 1
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('paged-current').getByTestId('page-1-0')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));
  // before the first page nothing turns: the menu shows instead of the previous chapter opening
  await page.goto(`/read/${ch1}`);
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // hide the menu
  await expect(page.getByTestId('page-indicator')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('page-indicator')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/read/${ch1}$`));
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
  await expect(libraryLine(page)).toContainText('Everything'); // the Library keeps the choice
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
  await pickScope(page, 'server');
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await page.getByTestId(`toggle-library-${paged.id}`).click();
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);

  await pickScope(page, 'mine');
  await expect(tile(page, 'Paged Saga')).toBeVisible();

  // and out again from the series page
  await tile(page, 'Paged Saga').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/In my library/);
  await page.getByTestId('toggle-library').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/Add to library/);
  await expect(page.getByTestId('series-toast')).toHaveText('Removed from your library. Your place is kept.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).not.toContain(paged.id);
});

test('my status: set on the series page, and the Library filters by it', async ({ page }, info) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api(`/api/shelf/${tower.id}`, { method: 'PUT' });
  await signIn(page);
  await library(page, 'mine');
  await tile(page, 'Tower of Tests').click();
  await expect(page.getByTestId('my-status')).toBeVisible();
  await page.getByTestId('my-status').click();
  await page.getByTestId('my-status-dropped').click();
  await expect(page.getByTestId('my-status')).toHaveText(/Dropped/);
  await expect.poll(async () => (await api(`/api/series/${tower.id}`)).my_status).toBe('dropped');

  await page.goBack();
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  // My status has its own page in the Filter sheet (1.14.0)
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-mine-dropped')).toHaveCount(0);
  await page.getByTestId('filter-row-mine').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('My status');
  await page.getByTestId('filter-mine-dropped').click();
  await page.getByTestId('filter-back').click();
  await expect(page.getByTestId('filter-row-mine')).toContainText('Dropped');
  await page.getByTestId('filters-done').click();
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('library').locator('[data-testid^="series-"]')).toHaveCount(1);
  await filterOff(page, info, 'm-dropped', { page: 'mine', value: 'Dropped' });
  await expect(page.getByTestId('active-filters')).toHaveCount(0);
  await expect(page.getByTestId('filters')).toHaveText('Filter');
  await api(`/api/shelf/${tower.id}/status`, { method: 'PUT', body: { status: 'reading' } });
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

  // Just released goes by the day the newest chapter came out (1.17.0), on the shelf or not, books among
  // them: Long Strip came out today; Tower of Tests, the old series downloaded last, is far behind
  const covers = (row: string) => page.getByTestId(row).locator('[data-testid^="series-"], [data-testid^="book-"]');
  await expect(covers('just-released').first()).toContainText('Long Strip');
  await expect(covers('just-released').first()).toContainText('Chapter 2, today');
  await expect(page.getByTestId('just-released')).toContainText('Paged Saga');
  await expect(page.getByTestId('just-released')).toContainText('EPUB, '); // a book, by the day it was published
  // right under it, New on the server: what arrived last first, whenever it came out
  await expect(covers('new-on-server').first()).toContainText('Tower of Tests');
  await expect(covers('new-on-server').first()).toContainText('Chapter 3, today');
  await expect(page.getByTestId('new-on-server')).toContainText('EPUB, today');
  const top = async (row: string) => (await page.getByTestId(row).boundingBox())!.y;
  expect(await top('just-released')).toBeLessThan(await top('new-on-server'));
  expect(await top('new-on-server')).toBeLessThan(await top('discover'));
  await expect(page.getByTestId('new-on-shelf')).toHaveCount(0);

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
    // the words are in the Library's own search field (1.15.0), on everything
    await expect(page.getByTestId('library-search')).toHaveValue('Paged');
    await expect(tile(page, 'Paged Saga')).toBeVisible();
    await expect(tile(page, 'Tower of Tests')).toHaveCount(0);
    await expect(libraryLine(page)).toContainText('Everything');
    await page.getByTestId('search-clear').click(); // off again
    await expect(tile(page, 'Tower of Tests')).toBeVisible();
  } else {
    // the search icon opens the Library on everything, its search field out and ready to type in
    await page.getByTestId('home-search').click();
    await expect(page.getByTestId('library-search')).toBeFocused();
    await expect(libraryLine(page)).toContainText('Everything');
    await page.getByTestId('library-search').fill('Paged');
    await expect(tile(page, 'Paged Saga')).toBeVisible();
    await expect(tile(page, 'Tower of Tests')).toHaveCount(0);
    await page.getByTestId('search-close').click(); // the search ends, the tab bar is back
    await expect(tile(page, 'Tower of Tests')).toBeVisible();
  }

  // the Bookmark's artwork opens the series with all its chapters, the Obi the page itself
  await tab(page, 'index').click();
  await page.getByTestId('bookmark-series').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
});

test('Home: one Continue row, the last open first, then series and books two to a column', async ({ page }) => {
  const all = await api('/api/library');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const paged = all.find((x: { title: string }) => x.title === 'Paged Saga');
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  const epub = books.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles')!;
  const audio = books.find((b) => b.kind === 'audiobook' && b.title === 'A Parade of Horribles')!;
  const second = async (id: number) => (await api(`/api/series/${id}`)).chapter_list[1].id;
  await api(`/api/progress/${await second(paged.id)}`, { method: 'PUT', body: { page: 1, completed: false } });
  await api(`/api/books/${epub.id}/progress`, { method: 'PUT', body: { fraction: 0.3 } });
  await api(`/api/books/${audio.id}/progress`, { method: 'PUT', body: { fraction: 0.2 } });
  await api(`/api/progress/${await second(tower.id)}`, { method: 'PUT', body: { page: 1, completed: false } }); // read last
  await signIn(page);

  // the Bookmark is the series read last; the rest follow in columns of two, books among them
  await expect(page.getByTestId('bookmark')).toContainText('Tower of Tests');
  const row = page.getByTestId('continue');
  await expect(row.getByTestId(`continue-book-${audio.id}`)).toContainText('Audiobook');
  await expect(row.getByTestId(`continue-book-${epub.id}`)).toContainText('30% read');
  await expect(row.getByTestId(`continue-${paged.id}`)).toBeAttached();
  const columns = row.getByTestId('continue-column');
  await expect(columns.first().locator('[data-testid^="continue-"][data-testid$="-read"], [data-testid^="continue-book-"][data-testid$="-open"]')).toHaveCount(
    2,
  );
  // Discover rows for books and audiobooks
  await expect(page.getByTestId('discover-books')).toBeVisible();
  await expect(page.getByTestId('discover-audiobooks')).toBeVisible();

  // a book in the row goes on reading or listening; its cover opens the book's page
  await row.getByTestId(`continue-book-${audio.id}-book`).click();
  await expect(page).toHaveURL(new RegExp(`/book/${audio.id}$`));
  for (const b of [epub, audio]) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
});

test('Discover is picked for the reader, says why, and learns from what was on screen and opened', async ({ page }) => {
  // a series not in My library and not started is something to discover
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  const picks = await api('/api/for-you?limit=20');
  expect(picks.series.length).toBeGreaterThan(0);
  const first = picks.series[0];
  await signIn(page);
  const row = page.getByTestId('discover');
  await expect(row).toBeVisible();
  // the server's order, each cover with why (or its chapters when there is nothing to say)
  const cover = row.locator('[data-testid^="series-"]').first();
  await expect(cover).toHaveAttribute('data-testid', `series-${first.id}`);
  if (first.reason) await expect(cover).toContainText(first.reason);
  // nothing to set: no mood to pick, no "Not for me"
  await expect(page.getByTestId('discover-mood')).toHaveCount(0);
  // a cover opens its series (the server counts the opening, without asking anything)
  await cover.click();
  await expect(page).toHaveURL(new RegExp(`/series/${first.id}$`));
});

test('See more opens the whole list, where a series can be added', async ({ page }) => {
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await signIn(page);
  await page.getByTestId('discover-more').click();
  await expect(page.getByTestId('more-discover')).toBeVisible();
  await expect(page.getByTestId('page-title').last()).toHaveText('Discover manhua');
  await page.getByTestId('more-discover').getByTestId(`toggle-library-${paged.id}`).click();
  await expect(page.getByTestId('more-toast')).toHaveText('Added to your library.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);
  await page.getByTestId('more-back').click();
  await expect(page.getByTestId('home')).toBeVisible();
});

test('See more on every row opens a page of its own, in the order of the row, and leaves the Library alone', async ({ page }) => {
  const all = await api('/api/library');
  const strip = all.find((x: { title: string }) => x.title === 'Long Strip');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const books: { id: number; kind: string; title: string; in_library: boolean }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  await signIn(page);
  const open = async (row: string, title: string) => {
    await page.getByTestId(`${row}-more`).click();
    await expect(page.getByTestId(`more-${row}`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/more/${row}$`));
    await expect(page.getByTestId('page-title').last()).toHaveText(title);
    return page.getByTestId(`more-${row}`).locator('[data-testid^="series-"], [data-testid^="book-"]');
  };
  const back = async () => {
    await page.getByTestId('more-back').click();
    await expect(page.getByTestId('home')).toBeVisible();
  };

  // Just released: by release date, series and books in one grid, each with which chapter and when
  let covers = await open('just-released', 'Just released');
  await expect(covers.first()).toHaveAttribute('data-testid', `series-${strip.id}`);
  await expect(covers.first()).toContainText('Chapter 2, today');
  await expect(page.getByTestId('more-just-released')).toContainText('Tower of Tests');
  await expect(page.getByTestId('more-just-released').locator('[data-testid^="book-"]').first()).toBeVisible();
  await back();

  // New on the server: by arrival
  covers = await open('new-on-server', 'New on the server');
  await expect(covers.first()).toHaveAttribute('data-testid', `series-${tower.id}`);
  await expect(covers.first()).toContainText('Chapter 3, today');
  await expect(page.getByTestId('more-new-on-server')).toContainText('Audiobook, today');
  await back();

  // the book rows: only that kind, and the Seal adds a book to My library from there
  covers = await open('discover-audiobooks', 'Discover audiobooks');
  const audio = books.filter((b) => b.kind === 'audiobook' && !b.in_library);
  await expect(covers).toHaveCount(audio.length);
  await back();
  covers = await open('discover-books', 'Discover books');
  const ebooks = books.filter((b) => b.kind === 'ebook' && !b.in_library);
  await expect(covers).toHaveCount(ebooks.length);
  const id = Number((await covers.first().getAttribute('data-testid'))!.replace('book-', ''));
  await page.getByTestId(`toggle-book-${id}`).click();
  await expect(page.getByTestId('more-toast')).toHaveText('Added to your library.');
  await expect.poll(async () => (await api('/api/books?scope=mine')).map((x: { id: number }) => x.id)).toContain(id);
  await api(`/api/books/${id}/shelf`, { method: 'DELETE' });
  await back();

  // the Library is as it was: no sort and no filter came from Home
  await library(page, 'server');
  await expect(page.getByTestId('sort')).toContainText('A to Z');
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

test('calendar: one agenda, what arrived above Today and what is coming below it, and signing out', async ({ page }) => {
  await signIn(page);
  await tab(page, 'calendar').click();
  const agenda = page.getByTestId('calendar');
  // no switches: everything on one list
  await expect(page.getByTestId('calendar-coming')).toHaveCount(0);
  await expect(page.getByTestId('calendar-mine')).toHaveCount(0);
  // Today: what this server got today (the seed's chapters came 13 hours apart, so how many of them
  // fall on today depends on the time the test runs: only the newest is sure to)
  const today = page.getByTestId('agenda-day-today');
  await expect(today).toContainText('Today');
  // ("Chapter 3", or "Chapters 2 and 3" when both came today)
  await expect(today.getByTestId(/^arrived-/).filter({ hasText: 'Tower of Tests' })).toContainText(/Chapter 3|Chapters [\d.]+ (and|to) 3/);
  // one row per series a day, however many chapters it got that day
  for (const day of await page.getByTestId(/^agenda-day-/).all()) {
    expect(
      await day
        .getByTestId(/^arrived-/)
        .filter({ hasText: 'Tower of Tests' })
        .count(),
    ).toBeLessThanOrEqual(1);
  }
  // below Today: what ManhuaScraper expects, also for series not in my library or not here at all
  await expect(agenda).toContainText('Chapter 4');
  await expect(agenda).toContainText('Not Here Yet');
  await expect(agenda).toContainText('On a break');
  // the whole history is here, so the top says so
  await expect(page.getByTestId('agenda-start')).toHaveText('Nothing came in before this.');
  await page.getByTestId('agenda-today').click();
  await expect(today).toBeInViewport();
  // the old Updates address lands on the agenda
  await page.goto('/updates?scope=mine');
  await expect(page.getByTestId('agenda-day-today')).toBeVisible();
  await settings(page, 'account');
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
});

/** A finger moving from y0 to y1 at x, as real touch events (phone project only). */
async function swipe(page: Page, x: number, y0: number, y1: number, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / steps }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('pull to refresh on a phone: the main pages load again, under their own sign', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await signIn(page);
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) asked.push(new URL(r.url()).pathname);
  });
  const pull = async (from: number, to: number) => {
    asked.length = 0;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: from }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: from + ((to - from) * i) / 12 }] });
      await page.waitForTimeout(16);
    }
    return cdp;
  };
  const visible = (id: string) => page.locator(`[data-testid="${id}"]:visible`);

  // (the Calendar has it too, but opens on Today in the middle of its list: it pulls once scrolled to its top)
  for (const [place, list] of [
    ['index', 'home'],
    ['library', 'library'],
  ] as const) {
    await tab(page, place).click();
    await expect(page.getByTestId(list)).toBeVisible();
    // a short pull: the dots come, then go back without loading anything
    let cdp = await pull(260, 340);
    await expect(visible('pulling')).toHaveCount(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(visible('pulling')).toHaveCount(0);
    expect(asked).toEqual([]);
    // far enough: the sign says so, and letting go loads the page again under it, then it goes
    cdp = await pull(260, 560);
    await expect(visible('pull-ready')).toHaveCount(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(visible('refreshing')).toHaveCount(1);
    await expect(visible('refreshing')).toHaveCount(0);
    expect(asked.length).toBeGreaterThan(0);
  }
});

test('search: the navigation opens it in the Library, where it works with the filters and the sort', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const all = await api('/api/library');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const paged = all.find((x: { title: string }) => x.title === 'Paged Saga');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // all read
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await signIn(page);
  await library(page, 'mine');
  await tab(page, 'index').click();
  const titles = () =>
    page
      .getByTestId('library')
      .locator('[data-testid^="series-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));

  // from any main screen: no page of its own, the Library as it was left, with its search field ready
  await page.getByTestId('nav-search').click();
  const field = page.getByTestId('library-search');
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/library/);
  await expect(libraryLine(page)).toContainText('My library');
  // phones: the field is a capsule grown over the tab bar's place, the tab bar faded away under it (1.21.0);
  // wide screens: in the header, the sidebar stays
  await expect(page.getByTestId('search-bar')).toHaveCount(phone ? 1 : 0);
  await expect(page.getByTestId('tab-bar-away')).toHaveCount(phone ? 1 : 0);
  if (phone) await expect(page.getByTestId('tab-bar-away')).toHaveCSS('opacity', '0');

  // every word of it, in any order, and the line under the title says where it looked
  await field.fill('tests tower');
  await expect.poll(titles).toEqual(['Tower of Tests']);
  await expect(libraryLine(page)).toHaveText('“tests tower” in My library, 1 found');

  // it searches the library that shows; what the rest of the server has is one press away
  await field.fill('paged');
  await expect(page.getByTestId('no-match')).toContainText('The rest of the server has 1');
  await page.getByTestId('search-everything').click();
  await expect.poll(titles).toEqual(['Paged Saga']);
  await expect(libraryLine(page)).toContainText('Everything');

  // people too (the server looks them up): Writer A wrote three, and is one press from their own page
  await field.fill('writer');
  await expect.poll(titles).toEqual(['Night Garden', 'Paged Saga', 'Tower of Tests']);
  await expect(page.getByTestId('search-people')).toContainText('Writer A');
  // ... together with the filters: Tower of Tests is all read
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-unread').click();
  await expect(page.getByTestId('filters-done')).toHaveText('Show 2');
  await page.getByTestId('filters-done').click();
  await expect.poll(titles).toEqual(['Night Garden', 'Paged Saga']);
  await expect(field).toHaveValue('writer');
  // ... and in the order of the sort
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-chapters').click();
  await expect.poll(titles).toEqual(['Paged Saga', 'Night Garden']);

  // a series opens from the results, and the search is still there on the way back
  await tile(page, 'Paged Saga').click();
  await expect(page.getByTestId('series-title')).toHaveText('Paged Saga');
  await page.goBack();
  await expect(field).toHaveValue('writer');
  await expect.poll(titles).toEqual(['Paged Saga', 'Night Garden']);

  // the search ends: the filter and the sort stay, and on phones the tab bar is back
  await page.getByTestId(phone ? 'search-close' : 'search-clear').click();
  await expect.poll(titles).toEqual(['Long Strip', 'Paged Saga', 'Night Garden']);
  await expect(page.getByTestId('search-bar')).toHaveCount(0);
  await expect(page.getByTestId('tab-bar-away')).toHaveCount(0);
  await expect(tab(page, 'library')).toBeVisible();
  await expect(page.getByTestId('filters')).toContainText('Filter, 1');
  if (!phone) await expect(page.getByTestId('active-unread')).toBeVisible();
  else await expect(page.getByTestId('active-filters')).toHaveCount(0); // phones: no chips on the screen
  await filterOff(page, info, 'unread');
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-title').click();

  // an old link to the search page lands in the Library, with its words
  await page.goto('/search?q=strip');
  await expect(page.getByTestId('library-search')).toHaveValue('strip');
  await expect.poll(titles).toEqual(['Long Strip']);
});

test('Sort and Filter: a drawer wherever the tab bar shows, a panel only beside the sidebar', async ({ page }, info) => {
  await signIn(page);
  await library(page, 'server');
  // a phone held sideways, a small tablet, a narrow window: still the tab bar, so still a drawer (1.15.0; a panel before)
  if (info.project.name === 'phone') await page.setViewportSize({ width: 800, height: 700 });
  const size = page.viewportSize()!;
  for (const [button, sheet] of [
    ['sort', 'sort-sheet'],
    ['filters', 'filter-sheet'],
  ]) {
    await page.getByTestId(button).click();
    await expect(page.getByTestId(sheet)).toBeVisible();
    await page.waitForTimeout(500); // slid up, or faded in
    const box = (await page.getByTestId(sheet).boundingBox())!;
    if (info.project.name === 'phone') {
      // from edge to edge, standing on the bottom of the screen
      expect(Math.round(box.width)).toBe(size.width);
      expect(Math.round(box.y + box.height)).toBe(size.height);
    } else {
      // the panel floats in the middle, as before
      expect(box.width).toBeLessThan(size.width * 0.6);
      expect(box.y + box.height).toBeLessThan(size.height - 20);
      expect(box.x).toBeGreaterThan(100);
    }
    if (sheet === 'sort-sheet')
      await page.mouse.click(size.width / 2, 12); // the page behind closes it
    else await page.getByTestId('filters-done').click();
    await expect(page.getByTestId(sheet)).toHaveCount(0);
  }
});

test('sheets on a phone: the list scrolls inside, a short pull springs back, a swipe down closes', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await signIn(page);
  await library(page, 'server');
  await page.getByTestId('filters').click();
  const sheet = page.getByTestId('filter-sheet');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(400); // slid up
  const box = (await sheet.boundingBox())!;
  const x = box.x + box.width / 2;
  // a short pull on the title: the sheet goes back up and stays open
  await swipe(page, x, box.y + 30, box.y + 80);
  await page.waitForTimeout(500);
  await expect(sheet).toBeVisible();
  expect(Math.round((await sheet.boundingBox())!.y)).toBe(Math.round(box.y));
  // the list scrolls inside the sheet, the sheet stays where it is
  await page.setViewportSize({ width: 412, height: 560 }); // short screen, so the filters overflow
  await page.waitForTimeout(400);
  const small = (await sheet.boundingBox())!;
  const scrolled = () =>
    page.evaluate(() => {
      const s = document.querySelector('[data-testid=filter-sheet]')!;
      return Math.max(0, ...[...s.querySelectorAll('div')].map((d) => d.scrollTop));
    });
  await swipe(page, x, small.y + small.height * 0.7, small.y + small.height * 0.3);
  await expect.poll(scrolled).toBeGreaterThan(0);
  expect(Math.round((await sheet.boundingBox())!.y)).toBe(Math.round(small.y));
  // a swipe down from the handle closes it
  await swipe(page, x, small.y + 8, small.y + 400);
  await expect(sheet).toHaveCount(0);
  // so does the backdrop
  await page.getByTestId('sort').click();
  await expect(page.getByTestId('sort-sheet')).toBeVisible();
  await page.touchscreen.tap(200, 40);
  await expect(page.getByTestId('sort-sheet')).toHaveCount(0);
});

/** A finger moving sideways from x0 to x1 at y; `hold` keeps it down at the end (phone project only). */
async function swipeX(page: Page, y: number, x0: number, x1: number, { steps = 12, hold = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y }] });
    await page.waitForTimeout(16);
  }
  const up = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  if (!hold) await up();
  return up;
}

test('Filter pages on a phone: a swipe right goes back with the finger, a short one springs back', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await signIn(page);
  await library(page, 'server');
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-sheet')).toBeVisible();
  await page.waitForTimeout(400); // slid up
  await page.getByTestId('filter-row-genres').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await expect(page.getByTestId('filter-unread')).toHaveCount(0); // slid in, the first page is gone from under it
  const sub = page.getByTestId('filter-page');
  const home = (await sub.boundingBox())!;
  const y = home.y + 120; // over the chips
  // the page follows the finger, with the first page beneath it
  const up = await swipeX(page, y, home.x + 30, home.x + 130, { hold: true });
  expect((await sub.boundingBox())!.x).toBeGreaterThan(home.x + 60);
  await expect(page.getByTestId('filter-row-genres')).toHaveCount(1);
  await up(); // let go before a third of the way: back into place, still on Genres
  await page.waitForTimeout(500);
  expect(Math.round((await sub.boundingBox())!.x)).toBe(Math.round(home.x));
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await expect(page.getByTestId('filter-row-genres')).toHaveCount(0);
  // far enough: back on the first page
  await swipeX(page, y, home.x + 20, home.x + home.width * 0.7);
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
  await expect(page.getByTestId('filter-row-genres')).toContainText('Any'); // the chips the finger crossed were not picked
  // a quick flick goes back too
  await page.getByTestId('filter-row-genres').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await page.waitForTimeout(400);
  await swipeX(page, y, home.x + 20, home.x + 80, { steps: 3 });
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
  // up and down on a page is still the sheet's: a swipe down from the page's title closes the sheet
  await page.getByTestId('filter-row-genres').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await page.waitForTimeout(400);
  const title = (await page.getByTestId('filter-page-title').boundingBox())!;
  await swipe(page, title.x + 20, title.y + 10, title.y + 400);
  await expect(page.getByTestId('filter-sheet')).toHaveCount(0);
  // and it opens on its first page again
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-row-genres')).toBeVisible();
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
});

test('Library: sort, filters and the quick 18+ switch', async ({ page }, info) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // all read
  await signIn(page);
  await library(page, 'server');
  await expect(tile(page, 'Night Garden')).toBeVisible();
  // only Sort and Filter on the page; the quick 18+ switch is in Filter, hides 18+ at once and says so
  await expect(page.getByTestId('adult-chip')).toHaveCount(0);
  await expect(page.getByTestId('sort-direction')).toHaveCount(0);
  await page.getByTestId('filters').click();
  await page.getByTestId('adult-chip').click();
  await expect(page.getByTestId('adult-toast')).toHaveText('18+ series are hidden.');
  await page.getByTestId('filters-done').click();
  await expect(tile(page, 'Night Garden')).toHaveCount(0);
  expect((await api('/api/me')).show_adult).toBe(false);
  await page.getByTestId('filters').click();
  await page.getByTestId('adult-chip').click();
  await page.getByTestId('filters-done').click();
  await expect(tile(page, 'Night Garden')).toBeVisible();
  // filters (1.14.0): a short first page, and a row for each kind of filter that opens its own page.
  // Only what has chapters waiting, only manhua
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-read-finished')).toHaveCount(0); // "Reading" is no filter of its own any more
  await expect(page.getByTestId('filter-media-comics')).toHaveCount(0); // on its page
  await page.getByTestId('filter-unread').click();
  await page.getByTestId('filter-row-media').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Media');
  await expect(page.getByTestId('filter-unread')).toHaveCount(0);
  await page.getByTestId('filter-media-comics').click();
  await page.getByTestId('filter-back').click();
  await expect(page.getByTestId('filter-row-media')).toContainText('Manhua');
  await page.getByTestId('filters-done').click();
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  await expect(tile(page, 'Tower of Tests')).toHaveCount(0); // all read
  await expect(page.getByTestId('filters')).toContainText('Filter, 2');
  if (info.project.name === 'desktop') {
    // wide screens: each filter that is on is a chip beside the toolbar, which turns it off again
    await page.getByTestId('active-media-comics').click();
    await page.getByTestId('active-unread').click();
  } else {
    // phones have no room for chips (1.15.0): the Filter sheet says what is on, and clears it
    await filterOff(page, info, '', { page: 'media', value: 'Manhua' });
  }
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  const titles = () =>
    page
      .getByTestId('library')
      .locator('[data-testid^="series-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  // staff: who is credited (here from ComicInfo.xml), with how many series; a page of the sheet clears on its own
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-row-staff').click();
  await expect(page.getByTestId('filter-staff-Writer A')).toContainText('Writer A 3');
  await expect(page.getByTestId('filter-page-clear')).toBeDisabled();
  await page.getByTestId('filter-staff-Artist B').click();
  await expect(page.getByTestId('filters-done')).toHaveText('Show 1');
  await page.getByTestId('filter-page-clear').click();
  await page.getByTestId('filter-staff-Artist B').click();
  await expect(page.getByRole('dialog')).toBeVisible(); // a panel takes keys once it has faded in, a quarter of a second
  await page.keyboard.press('Escape'); // back to the first page, the sheet stays
  await expect(page.getByTestId('filter-row-staff')).toContainText('Artist B');
  await page.getByTestId('filters-done').click();
  await expect.poll(titles).toEqual(['Tower of Tests']);
  await filterOff(page, info, 'staff-Artist B', { page: 'staff', value: 'Artist B' });
  await expect(tile(page, 'Paged Saga')).toBeVisible();
  // sort: most chapters first, then the other way round
  await page.getByTestId('sort').click();
  await expect(page.getByTestId('sort-unread')).toHaveCount(0); // "Most unread" is gone
  await page.getByTestId('sort-chapters').click();
  await expect(page.getByTestId('sort')).toContainText('Most chapters');
  await expect.poll(async () => (await titles())[0]).toBe('Tower of Tests');
  // ascending and descending are in Sort too
  await page.getByTestId('sort').click();
  await page.getByTestId('order-ascending').click();
  await expect.poll(async () => (await titles()).at(-1)).toBe('Tower of Tests');
  // the choice is kept on this device
  await page.reload();
  await expect(libraryLine(page)).toContainText('Everything');
  await expect(page.getByTestId('sort')).toContainText('Most chapters');
  // Just released goes by the day the newest chapter came out: Tower of Tests is years old, though it arrived last
  const series = ['Long Strip', 'Night Garden', 'Paged Saga', 'Tower of Tests'];
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-released').click();
  await expect.poll(titles).toEqual(series);
  // New on the server goes by when the newest chapter arrived
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-added').click();
  await expect.poll(titles).toEqual([...series].reverse());
  // Last read lists only what was read, the last read first
  const read = (await api('/api/library'))
    .filter((x: { last_read_at: string | null }) => x.last_read_at)
    .sort((a: { last_read_at: string }, b: { last_read_at: string }) => b.last_read_at.localeCompare(a.last_read_at))
    .map((x: { title: string }) => x.title);
  expect(read[0]).toBe('Tower of Tests');
  expect(read.length).toBeLessThan(series.length);
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-recent').click();
  await expect.poll(titles).toEqual(read);
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-title').click();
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
  await settings(page, 'account');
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
  await settings(page, 'account');
  await page.getByTestId('adult-server').click();
  await expect(page.getByTestId('account-settings')).toContainText('Shown now');
  await expect(await onServer(page, 'Night Garden')).toBeVisible();

  // a new password keeps this device signed in
  await settings(page, 'account');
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
  await settings(page, 'account');
  await page.getByTestId('sign-out').click();
  await signIn(page, 'alice', 'alice-new-pass');
});

/** The 6-digit code an authenticator app shows for a base32 secret (RFC 6238), `ahead` steps of 30 s from now. */
function totp(secret: string, ahead = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/\s/g, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('two-step sign-in, signed-in devices, and the admin security page', async ({ page }) => {
  await freshReader();
  await signIn(page, 'alice', 'alice-pass');
  await settings(page, 'account');
  await expect(page.getByTestId('devices-settings')).toContainText('(this one)');
  await expect(async () => {
    await page.getByTestId('two-factor-password').fill('alice-pass');
    await expect(page.getByTestId('two-factor-password')).toHaveValue('alice-pass', { timeout: 500 });
  }).toPass();
  await page.getByTestId('two-factor-start').click();
  await expect(page.getByTestId('two-factor-qr')).toBeVisible();
  const secret = (await page.getByTestId('two-factor-secret').textContent()) ?? '';
  await page.getByTestId('two-factor-confirm-code').fill(totp(secret));
  await page.getByTestId('two-factor-confirm').click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  await expect(page.getByTestId('two-factor-settings')).toContainText('10 recovery codes left');

  // signing in again asks for a code after the password
  await page.getByTestId('sign-out').click();
  await page.getByTestId('username').fill('alice');
  await page.getByTestId('password').fill('alice-pass');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('two-factor-code')).toBeVisible();
  await page.getByTestId('two-factor-code').fill(totp(secret, 1));
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);

  // an admin sees it in the security log, and the 18+ check
  await settings(page, 'account');
  await page.getByTestId('sign-out').click();
  await signIn(page);
  await settings(page, 'admin', 'security');
  await expect(page.getByTestId('internet-settings')).toContainText('On the home network');
  await expect(page.getByTestId('security-log')).toContainText('Turned on two-step sign-in');
  await settings(page, 'admin', 'library');
  await expect(page.getByTestId('adult-check')).toContainText('18+ check');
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

test('lists: an admin sets up AniList, readers see where to link it, and a series can be rated', async ({ page }) => {
  await api('/api/settings', { method: 'PUT', body: { anilist_client_id: '', mal_client_id: '', anilist_redirect_url: '', mal_redirect_url: '' } });
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api(`/api/series/${tower.id}/rating`, { method: 'PUT', body: { score: null } });
  await signIn(page);
  await settings(page, 'lists');
  // Nothing set up yet: readers are told an admin does it first
  await expect(page.getByTestId('lists-settings')).toContainText('An admin sets this up first');
  await settings(page, 'admin', 'list-sites');
  await expect(page.getByTestId('redirect-anilist')).toHaveText('http://localhost:8788/api/lists/anilist/callback');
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
  await settings(page, 'lists');
  await expect(page.getByTestId('list-anilist-status')).toHaveText('Not linked');
  await expect(page.getByTestId('list-anilist-link')).toBeEnabled();
  await expect(page.getByTestId('list-mal-status')).toHaveText('Not set up on this server yet');
  await expect(page.getByTestId('list-anilist-have-code')).toHaveCount(0); // the site comes back here by itself

  // A server AniList can't send readers back to: AniList's copy-the-code page, and a box to paste into
  await settings(page, 'admin', 'list-sites');
  await page.getByTestId('anilist-use-pin').click();
  await expect(page.getByTestId('anilist-redirect')).toHaveValue('https://anilist.co/api/v2/oauth/pin');
  await page.getByTestId('list-sites-save').click();
  await expect(page.getByTestId('list-sites-message')).toContainText('Saved');
  await expect(page.getByTestId('redirect-anilist')).toHaveText('https://anilist.co/api/v2/oauth/pin');
  await settings(page, 'lists');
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

test('with ManhuaScraper connected: what is still coming on a series page, and the requests page', async ({ page }) => {
  await signIn(page);
  await (await onServer(page, 'Tower of Tests')).click();
  await expect(page.getByTestId('series-scraper')).toContainText('1 chapter not found on any site yet');
  await expect(page.getByTestId('series-scraper')).toContainText('Next: chapter 4');
  await page.getByTestId('series-back').click();
  await page.getByTestId('ask-for-series').click();
  await expect(page.getByTestId('requests-title')).toBeVisible();
  await expect(page.getByTestId('discover-search')).toBeVisible();
});

test('asking: a series from every site ManhuaScraper uses, a book from Chaptarr once it is connected', async ({ page }) => {
  const DEX_ONLY = 'aaaaaaaa-0000-4000-8000-000000000002';
  const clear = async () => {
    await api('/api/settings', { method: 'PUT', body: { chaptarr_url: '' } });
    for (const r of (await api('/api/requests')).requests) await api(`/api/requests/${r.id}`, { method: 'DELETE' });
  };
  await clear();
  try {
    await signIn(page);
    await library(page, 'server');
    await page.getByTestId('ask-for-series').click();
    // an admin sees every kind, also the one that is not connected yet
    await expect(page.getByTestId('requests-title')).toHaveText('Ask for something');
    await expect(page.getByTestId('discover-sources')).toHaveText('Looks on MangaUpdates, MangaDex and PornhwaDB.');
    await page.getByTestId('discover-search').fill('harbor');
    await page.getByTestId('discover-go').click();
    // the same series on two sites is one row; the novel stays apart; one only MangaDex has
    await expect(page.getByTestId('found-81001')).toContainText('Manhua, 2022, 142 chapters');
    await expect(page.getByTestId('from-81001')).toHaveText('On MangaUpdates and MangaDex');
    await expect(page.getByTestId('from-81002')).toHaveText('On MangaUpdates');
    await expect(page.getByTestId(`from-${DEX_ONLY}`)).toHaveText('On MangaDex');
    await expect(page.getByTestId('found-aaaaaaaa-0000-4000-8000-000000000001')).toHaveCount(0);
    await page.getByTestId(`ask-${DEX_ONLY}`).click();
    await expect(page.getByTestId('request-toast')).toContainText('Harbor Cats is added');
    await expect(page.getByTestId(`asked-${DEX_ONLY}`)).toHaveText('Downloading');
    expect((await api('/api/requests')).requests.map((r: { indexer: string; title: string }) => [r.indexer, r.title])).toEqual([['mangadex', 'Harbor Cats']]);

    // books: Chaptarr is not connected, and the page says where to connect it
    await page.getByTestId('ask-kind-audiobook').click();
    await expect(page.getByTestId('ask-connect')).toContainText('Chaptarr is not connected');
    await expect(page.getByTestId('discover-search')).toHaveCount(0);
    await page.getByTestId('ask-connect-go').click();
    await expect(page.getByTestId('chaptarr-settings')).toBeVisible();
    await page.getByTestId('chaptarr-url').fill('http://127.0.0.1:8789');
    await page.getByTestId('chaptarr-key').fill('e2e-chaptarr-key');
    await page.getByTestId('chaptarr-save').click();
    await expect(page.getByTestId('chaptarr-message')).toContainText('Connected to Chaptarr');
    await page.goBack();
    await expect(page.getByTestId('requests-title')).toBeVisible();
    await page.getByTestId('ask-kind-audiobook').click();
    await expect(page.getByTestId('discover-sources')).toHaveText('Looks in Chaptarr.');
    await page.getByTestId('discover-search').fill('orchard');
    await page.getByTestId('discover-go').click();
    await expect(page.getByTestId('found-hc:501')).toContainText('Mira Vale, 2024');
    await expect(page.getByTestId('found-hc:503')).toBeVisible();
    await expect(page.getByTestId('found-hc:502')).toHaveCount(0); // a study guide
    await page.getByTestId('ask-hc:501').click();
    await expect(page.getByTestId('request-toast').last()).toContainText('The Glass Orchard by Mira Vale is sent to Chaptarr');
    expect((await api('/api/requests')).requests.map((r: { indexer: string; status: string }) => [r.indexer, r.status])).toContainEqual([
      'chaptarr-audiobook',
      'approved',
    ]);
  } finally {
    await clear();
  }
});

test('books: mixed into the Library, an EPUB keeps its place, an audiobook keeps playing in the mini player', async ({ page }, info) => {
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  const epub = books.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles')!;
  const audio = books.find((b) => b.kind === 'audiobook' && b.title === 'A Parade of Horribles')!;
  await signIn(page);
  await library(page, 'server');
  // one list: series and books together, no switch; the Media filter narrows it
  await expect(page.getByTestId('kind-ebook')).toHaveCount(0);
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('library').getByTestId(`book-${epub.id}`)).toBeVisible();
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-row-media').click();
  await page.getByTestId('filter-media-ebook').click();
  await page.getByTestId('filters-done').click();
  await expect(tile(page, 'Tower of Tests')).toHaveCount(0);
  await expect(page.getByTestId('library').getByTestId(`book-${audio.id}`)).toHaveCount(0);
  await filterOff(page, info, 'media-ebook', { page: 'media', value: 'Books' });
  await page.getByTestId('library').getByTestId(`book-${epub.id}`).click();
  await expect(page.getByTestId('book-title')).toHaveText('A Parade of Horribles');
  await expect(page.getByTestId('book-open')).toContainText('Start reading');
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('book-reader')).toBeVisible();
  const size = page.viewportSize()!;
  // the right side turns the page; give epub.js time to lay out the book first
  await expect(page.locator('iframe').first()).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(
      async () => {
        await page.mouse.click(size.width * 0.92, size.height * 0.5);
        return (await api(`/api/books/${epub.id}`)).progress?.fraction ?? 0;
      },
      { timeout: 30_000, intervals: [1500] },
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId('reader-back')).toBeHidden(); // the bars go away by themselves
  // the middle shows them (a tap while the page is still turning can be taken by the turn)
  await expect(async () => {
    if (!(await page.getByTestId('reader-back').isVisible())) await page.mouse.click(size.width * 0.5, size.height * 0.5);
    await expect(page.getByTestId('reader-back')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  // the button beside the progress line turns the page too (1.6.1)
  const cfi = async () => (await api(`/api/books/${epub.id}`)).progress?.position?.cfi ?? '';
  const before = await cfi();
  await page.getByTestId('page-next').click();
  await expect.poll(cfi, { timeout: 10_000 }).not.toBe(before);
  // one long scroll instead of pages: no page buttons, and reading on hides the bars
  await page.getByTestId('reader-look').click();
  await page.getByTestId('flow-scroll').click();
  await page.mouse.click(8, 8); // the scrim around the sheet closes it
  await expect(page.getByTestId('look-sheet')).toBeHidden();
  await expect(page.getByTestId('page-next')).toHaveCount(0);
  await expect(page.locator('.epub-container')).toHaveCSS('overflow-y', 'scroll', { timeout: 15_000 });
  const scrolled = await cfi();
  await expect(async () => {
    await page.mouse.move(size.width * 0.5, size.height * 0.5);
    await page.mouse.wheel(0, 600);
    await expect(page.getByTestId('reader-back')).toBeHidden({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect.poll(cfi, { timeout: 10_000 }).not.toBe(scrolled);
  await page.mouse.wheel(0, -300); // back up shows them again
  await expect(page.getByTestId('reader-back')).toBeVisible();
  // leaving and coming back opens at the same line, not the top of the chapter (1.6.2)
  const topLine = () =>
    page.evaluate(() => {
      const host = document.querySelector('[data-testid=epub-host]')!.getBoundingClientRect();
      for (const f of Array.from(document.querySelectorAll<HTMLIFrameElement>('.epub-container iframe'))) {
        const r = f.getBoundingClientRect();
        if (r.bottom <= host.top + 4 || r.top > host.top + 4) continue;
        for (let y = host.top + 4 - r.top; y < host.top + 200 - r.top; y += 4) {
          const c = f.contentDocument!.caretRangeFromPoint(40, y);
          if (!c || c.startContainer.nodeType !== 3) continue;
          const one = c.cloneRange();
          one.setEnd(c.startContainer, Math.min(c.startOffset + 1, c.startContainer.textContent!.length));
          const line = one.getBoundingClientRect();
          if (line.height && line.top + line.height / 2 < host.top - r.top) continue; // mostly above the top
          return `${c.startContainer.textContent!.slice(0, 30)}@${c.startOffset}`;
        }
      }
      return null;
    });
  await page.waitForTimeout(1000); // the scroll settles
  const left = await topLine();
  expect(left).toBeTruthy();
  await page.getByTestId('reader-back').click();
  await expect(page.getByTestId('book-open')).toContainText('Continue');
  await page.getByTestId('book-open').click();
  await expect(page.locator('.epub-container')).toHaveCSS('overflow-y', 'scroll', { timeout: 15_000 });
  await expect.poll(topLine, { timeout: 15_000 }).toBe(left);
  await page.goBack();
  await expect(page.getByTestId('book-open')).toContainText('Continue');

  // an audiobook: plays, and keeps playing in the mini player
  await page.getByTestId('book-back').click();
  // found with the search, by its author: the Library's own list, narrowed (1.15.0)
  const carl = books.find((b) => b.kind === 'audiobook' && b.title === "Carl's Doomsday Scenario")!;
  await page.getByTestId('nav-search').click();
  await page.getByTestId('library-search').fill('dinniman');
  await expect(tile(page, 'Tower of Tests')).toHaveCount(0);
  await expect(page.getByTestId('library').getByTestId(`book-${epub.id}`)).toBeVisible();
  await page.getByTestId('library').getByTestId(`book-${carl.id}`).click();
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('player-chapter')).toBeVisible();
  await expect(page.getByTestId('player-time')).not.toHaveText('0:00', { timeout: 15_000 });
  await page.getByTestId('player-back').click();
  await page.getByTestId('book-back').click(); // back to the Library, the search as it was
  await expect(page.getByTestId('library-search')).toHaveValue('dinniman');
  await page.getByTestId(info.project.name === 'phone' ? 'search-close' : 'search-clear').click();
  await expect(tile(page, 'Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId('mini-close').click();
  await expect(page.getByTestId('mini-player')).toHaveCount(0);
});

test('audiobooks: the text to read along, and the mini player on every screen while a book plays', async ({ page }, info) => {
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  // this audiobook is in the library as an ebook too (e2e/seed.mts); Two Discs is not
  const audio = books.find((b) => b.kind === 'audiobook' && b.title === "Carl's Doomsday Scenario")!;
  const discs = books.find((b) => b.kind === 'audiobook' && b.title === 'Two Discs')!;
  const text = await api(`/api/books/${audio.id}/text`);
  expect(text.ebook.title).toBe("Carl's Doomsday Scenario");
  expect(text.sections.map((s: { title: string }) => s.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const [ch1] = (await api(`/api/series/${tower.id}`)).chapter_list.map((c: { id: number }) => c.id);

  await signIn(page);
  await library(page, 'server');
  await page.getByTestId('library').getByTestId(`book-${audio.id}`).click();
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('player-chapter')).toBeVisible();
  await expect(page.getByTestId('mini-player')).toHaveCount(0); // the player itself needs none

  // Text: the chapter being read, the line it has reached marked, moving on while it plays
  await expect(page.getByTestId('player-text-panel')).toHaveCount(0);
  await page.getByTestId('player-text').click();
  await expect(page.getByTestId('text-note')).toContainText('estimate');
  await expect(page.getByTestId('text-scroll')).toContainText('Paragraph 1 of chapter');
  await expect(page.getByTestId('player-title')).toHaveText("Carl's Doomsday Scenario");
  const marked = page.getByTestId('text-scroll').locator('[aria-current="true"]');
  const line = async () =>
    Number(
      (
        (await marked
          .first()
          .getAttribute('data-testid', { timeout: 2000 })
          .catch(() => null)) ?? 'text-line--1'
      ).replace('text-line-', ''),
    );
  await expect.poll(line, { timeout: 15_000 }).toBeGreaterThan(2);
  await page.getByTestId('player-toggle').click(); // pause, so the place holds still
  await expect(page.getByTestId('player-toggle')).toHaveAccessibleName('Play');
  // a tap on a line goes there
  await page.getByTestId('text-line-20').scrollIntoViewIfNeeded();
  await page.getByTestId('text-line-20').click();
  await expect.poll(line).toBeGreaterThanOrEqual(19);
  expect(await line()).toBeLessThanOrEqual(21);
  // scrolling by hand stops the following; the button takes it up again
  await expect(page.getByTestId('text-follow')).toHaveCount(0);
  await page.getByTestId('text-scroll').hover();
  await page.mouse.wheel(0, -200);
  await expect(page.getByTestId('text-follow')).toBeVisible();
  await page.getByTestId('text-follow').click();
  await expect(page.getByTestId('text-follow')).toHaveCount(0);
  await expect(marked.first()).toBeInViewport();
  // on a phone the text takes the cover's place; on a wide screen it stands beside the player
  const panel = (await page.getByTestId('player-text-panel').boundingBox())!;
  const view = page.viewportSize()!;
  if (info.project.name === 'desktop') expect(panel.x).toBeGreaterThan(view.width * 0.4);
  else expect(panel.width).toBe(view.width);

  // the mini player: on the book's page, in the Library, on a series page, in the search, in a reader with its bars
  await page.getByTestId('player-back').click();
  await expect(page.getByTestId('book-title')).toBeVisible();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId('book-back').click();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await tile(page, 'Tower of Tests').click();
  await expect(page.getByTestId('series-title')).toHaveText('Tower of Tests');
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId(`chapter-${ch1}`).click();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toBeVisible();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  // above the reader's bottom bar, never on it
  const bar = (await page.getByTestId('page-indicator').boundingBox())!;
  const mini = (await page.getByTestId('mini-player').boundingBox())!;
  expect(mini.y + mini.height).toBeLessThanOrEqual(bar.y);
  const box = (await page.getByTestId('vertical-reader').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // the bars go, and the mini player with them
  await expect(page.getByTestId('page-indicator')).toHaveCount(0);
  await expect(page.getByTestId('mini-player')).toHaveCount(0);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId('reader-close').click();
  await page.getByTestId('series-back').click();
  await page.getByTestId('nav-search').click();
  await expect(page.getByTestId('library-search')).toBeFocused();
  // a phone's search bar carries it above its field (the keyboard lifts both); a wide screen keeps the card in the corner
  await expect(page.getByTestId(info.project.name === 'desktop' ? 'mini-player' : 'mini-player-search')).toBeVisible();
  await expect(page.getByTestId(info.project.name === 'desktop' ? 'mini-player-search' : 'mini-player')).toHaveCount(0);
  if (info.project.name === 'phone') await page.getByTestId('search-close').click();

  // back in the player from the mini player: the text is still on; an audiobook without its ebook says what is missing
  await page.getByTestId('mini-player').click();
  await expect(page.getByTestId('text-scroll')).toBeVisible();
  await page.getByTestId('player-back').click();
  await page.getByTestId('mini-close').click();
  await expect(page.getByTestId('mini-player')).toHaveCount(0);
  await page.getByTestId('library').getByTestId(`book-${discs.id}`).click();
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('text-none')).toContainText('No text for this audiobook yet');
  await page.getByTestId('player-text').click();
  await expect(page.getByTestId('text-none')).toHaveCount(0);
  await expect(page.getByTestId('player-title')).toHaveText('Two Discs');
});

test('libraries: an admin browses the mounted folders to add one', async ({ page }) => {
  await signIn(page);
  await settings(page, 'admin', 'library');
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

test('books: an admin sees book folders and the optional Chaptarr page', async ({ page }) => {
  await signIn(page);
  await settings(page, 'admin', 'library');
  await expect(page.getByTestId('library-settings')).toContainText('Books and audiobooks');
  await expect(page.getByTestId('books-status')).toContainText('audiobook');
  await page.getByTestId('library-new').click();
  await expect(page.getByTestId('folder-picker')).toBeVisible();
  await page.getByTestId('library-kind-books').click();
  await expect(page.getByTestId('library-path')).toHaveAttribute('placeholder', /books/);
  await settings(page, 'admin', 'chaptarr');
  await expect(page.getByTestId('chaptarr-settings')).toBeVisible();
  await expect(page.getByTestId('chaptarr-test')).toBeDisabled();
});

test('languages: the browser language by default, Settings › Language for the whole app, kept on the account', async ({ browser, page }) => {
  for (const u of await api('/api/users')) if (u.username === 'lena') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  await api('/api/users', { method: 'POST', body: { username: 'lena', password: 'lena-pass' } });

  // a French browser gets the app in French before anyone signs in
  const fr = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 800 } });
  const frPage = await fr.newPage();
  await frPage.goto('/');
  await expect(frPage.getByTestId('sign-in')).toContainText('Se connecter');
  await fr.close();

  // an English browser: English, until lena picks German in Settings
  await signIn(page, 'lena', 'lena-pass');
  await settings(page, 'language');
  await expect(page.getByTestId('language-settings')).toContainText('Same as this device');
  await page.getByTestId('language-de').click();
  await expect(page.getByTestId('settings-page-title')).toHaveText('Sprache'); // the app draws again, on the same page
  await expect(page.getByTestId('language-cover')).toHaveCount(0); // under a cover that is gone again
  await expect(page.getByTestId('language-settings')).toContainText('Für die ganze App');
  await expect(tab(page, 'library')).toContainText('Bibliothek');

  // kept on the account: another browser signs in and gets German too
  const other = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 800 } });
  const otherPage = await other.newPage();
  await signInAnyLanguage(otherPage, 'lena', 'lena-pass');
  await expect(otherPage.getByTestId('nav-settings')).toContainText('Einstellungen');
  await other.close();

  // and back to the device's language
  await settings(page, 'language');
  await page.getByTestId('language-auto').click();
  await expect(page.getByTestId('settings-page-title')).toHaveText('Language');
  await expect(tab(page, 'library')).toContainText('Library');
});

/** signIn() without checking the greeting, which is in the account's language. */
async function signInAnyLanguage(page: Page, username: string, password: string) {
  await page.goto('/');
  await page.getByTestId('username').fill(username);
  await page.getByTestId('password').fill(password);
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('nav-settings')).toBeVisible();
}
