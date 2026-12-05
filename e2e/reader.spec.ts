import { readFileSync } from 'node:fs';

import { expect, Page, test } from '@playwright/test';

import { compareVersions } from '../src/lib/api';

const API = 'http://localhost:8787';
const ROOT = process.env.E2E_ROOT ?? '/tmp/manhuareader-e2e';
const apiKey = () => JSON.parse(readFileSync(`${ROOT}/config/auth.json`, 'utf8')).api_key as string;

async function api(path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'X-Api-Key': apiKey(), 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function signIn(page: Page, username = 'reader', password = 'reader-pass') {
  await page.goto('/');
  await expect(page.getByTestId('server')).toHaveValue('http://localhost:8787'); // from config.json
  await page.getByTestId('username').fill(username);
  await page.getByTestId('password').fill(password);
  await page.getByTestId('sign-in').click();
  await expect(page.getByText('Tower of Tests').first()).toBeVisible();
}

test.beforeEach(async () => {
  await api('/api/settings', { method: 'PUT', body: { show_adult: true } });
  for (const s of await api('/api/reader/library')) await api('/api/reader/progress', { method: 'POST', body: { series_id: s.id, read: false } });
});

test('a wrong password is refused with a message', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('username').fill('reader');
  await page.getByTestId('password').fill('wrong-password');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('login-error')).toContainText('Wrong user name or password');
});

test('an address that is not ManhuaScraper is explained', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('server').fill('http://localhost:8788');
  await page.getByTestId('username').fill('reader');
  await page.getByTestId('password').fill('reader-pass');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('login-error')).toBeVisible();
});

test('read a webtoon chapter to the end, go on to the next, progress syncs', async ({ page }) => {
  await signIn(page);
  await page.getByLabel('Tower of Tests').first().click();
  await expect(page.getByTestId('series-title')).toHaveText('Tower of Tests');
  await page.getByTestId('read-next').click(); // "Start reading Chapter 1"
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 4');
  await expect(page.getByTestId('page-0')).toBeVisible();

  // scroll to the end of the chapter
  await page.getByTestId('next-chapter').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('page-indicator-small')).toHaveText('4 / 4');
  const tower = (await api('/api/reader/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const ch2 = (await api(`/api/reader/series/${tower.id}`)).chapter_list[1].id;
  await page.getByTestId('next-chapter').click();
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));
  await expect(page.getByTestId('page-0')).toBeVisible();

  // chapter 1 is read on the server
  await expect
    .poll(async () => (await api('/api/reader/library')).find((s: { title: string }) => s.title === 'Tower of Tests').read)
    .toBe(1);
  await page.getByTestId('reader-close').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 2');
});

test('paged mode: arrows, tapping the edge, and the saved page', async ({ page }) => {
  await signIn(page);
  await page.getByLabel('Paged Saga').first().click();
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
  await expect
    .poll(async () => (await api('/api/reader/library')).find((s: { title: string }) => s.title === 'Paged Saga').next.progress?.page)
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
  await page.getByLabel('Tower of Tests').first().click();
  const s = (await api('/api/reader/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  const detail = await api(`/api/reader/series/${s.id}`);
  const ch2 = detail.chapter_list[1].id;
  await page.getByTestId(`chapter-menu-${ch2}`).click();
  await page.getByTestId('mark-earlier').click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 3');
  await page.goto('/');
  await expect(page.getByTestId(`series-${s.id}`).last()).toContainText('1 unread');
});

test('18+ series disappear when ManhuaScraper hides them', async ({ page }) => {
  await signIn(page);
  await expect(page.getByLabel('Night Garden')).toBeVisible();
  await api('/api/settings', { method: 'PUT', body: { show_adult: false } });
  await page.reload();
  await expect(page.getByLabel('Tower of Tests').first()).toBeVisible();
  await expect(page.getByLabel('Night Garden')).toHaveCount(0);
});

test('updates list and signing out', async ({ page }) => {
  await signIn(page);
  await page.getByText('Updates', { exact: true }).click();
  await expect(page.getByTestId('updates')).toContainText('Tower of Tests');
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
});

// ------------------------------------------------------------------ several users (ManhuaScraper 2.3.0+)

/** A tab of the tab bar (screens stay mounted, so their titles would match too). */
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`${name}$`) });

async function serverVersion(): Promise<string> {
  return (await (await fetch(`${API}/api/reader/server`)).json()).version;
}

/** A fresh reader account "alice" (removed first if an earlier run left it). */
async function freshReader(allowAdult = false): Promise<number> {
  for (const u of await api('/api/users')) if (u.username === 'alice') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  return (await api('/api/users', { method: 'POST', body: { username: 'alice', password: 'alice-pass', allow_adult: allowAdult } })).id;
}

test('a second user: own account, 18+ only when allowed, own password', async ({ page }) => {
  test.skip(compareVersions(await serverVersion(), '2.3.0') < 0, 'needs ManhuaScraper 2.3.0 (several users)');
  const id = await freshReader();
  await signIn(page, 'alice', 'alice-pass');
  await expect(page.getByLabel('Night Garden')).toHaveCount(0); // 18+ not allowed, though ManhuaScraper shows it
  await tab(page, 'Settings').click();
  await expect(page.getByTestId('account-name')).toHaveText('alice');
  await expect(page.getByTestId('account-settings')).toContainText('Reader');
  await expect(page.getByTestId('account-settings')).toContainText('An admin can allow them');

  // allowed now: alice chooses to hide them anyway, then follows ManhuaScraper again
  await api(`/api/users/${id}`, { method: 'PUT', body: { allow_adult: true } });
  await page.reload();
  await page.getByTestId('adult-hide').click();
  await expect(page.getByTestId('account-settings')).toContainText('Hidden now');
  await tab(page, 'Library').click();
  await expect(page.getByLabel('Tower of Tests').first()).toBeVisible();
  await expect(page.getByLabel('Night Garden')).toHaveCount(0);
  await tab(page, 'Settings').click();
  await page.getByTestId('adult-server').click();
  await expect(page.getByTestId('account-settings')).toContainText('Shown now');
  await tab(page, 'Library').click();
  await expect(page.getByLabel('Night Garden')).toBeVisible();

  // a new password keeps this device signed in
  await tab(page, 'Settings').click();
  // the screen may still settle right after switching tabs: fill until the fields keep their text
  await expect(async () => {
    await page.getByTestId('current-password').fill('alice-pass');
    await page.getByTestId('new-password').fill('alice-new-pass');
    await page.getByTestId('confirm-password').fill('alice-new-pass');
    await expect(page.getByTestId('current-password')).toHaveValue('alice-pass', { timeout: 500 });
  }).toPass();
  await page.getByTestId('change-password').click();
  await expect(page.getByTestId('account-message')).toContainText('Password changed');
  await tab(page, 'Library').click();
  await expect(page.getByLabel('Tower of Tests').first()).toBeVisible();
  await tab(page, 'Settings').click();
  await page.getByTestId('sign-out').click();
  await signIn(page, 'alice', 'alice-new-pass');
});

test("each user's reading progress is their own", async ({ page }) => {
  test.skip(compareVersions(await serverVersion(), '2.3.0') < 0, 'needs ManhuaScraper 2.3.0 (several users)');
  await freshReader();
  const tower = (await api('/api/reader/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  await api('/api/reader/progress', { method: 'POST', body: { series_id: tower.id } }); // the admin read it all
  await signIn(page, 'alice', 'alice-pass');
  await page.getByLabel('Tower of Tests').first().click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 1'); // alice starts at the beginning
});
