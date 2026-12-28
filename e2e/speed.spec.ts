/**
 * Keeps the app quick (1.46.0) by checking what makes it quick, not milliseconds, which differ on every
 * machine: what is asked for after a tap, and what is on the screen before the answers arrive.
 */
import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import { api } from './support/api';

const PAGE = /\/api\/chapters\/(\d+)\/pages\/(\d+)/;

/** The pages of chapters asked for from the server's point of view: not those the browser had. */
function pagesAskedFor(page: Page): string[] {
  const asked: string[] = [];
  page.on('requestfinished', async (r) => {
    const m = PAGE.exec(r.url());
    if (m && !(await r.response())?.fromServiceWorker() && (await r.sizes().catch(() => null))?.responseBodySize) asked.push(`${m[1]}:${m[2]}`);
  });
  return asked;
}

const idOf = async (title: string) => (await api('/api/library')).find((s: { title: string }) => s.title === title);

test('Continue opens on pages that are here already, and fetching them marks nothing', async ({ page, app }) => {
  const saga = await idOf('Paged Saga');
  const next = saga.next.id;
  await api(`/api/progress/${next}`, { method: 'PUT', body: { page: 1, pages: 4, offset: 0, completed: false } });
  const asked = pagesAskedFor(page);
  await app.signIn();
  await expect(page.getByTestId('bookmark')).toContainText('page 2 of');
  await expect.poll(() => asked.filter((a) => a.startsWith(`${next}:`)).length).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(300);
  const before = asked.length;
  expect(asked).toContain(`${next}:1`);

  await page.getByTestId('bookmark-read').click();
  await expect(page.getByTestId('page-1')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText(/^2 \/ /);
  // the page itself is in place, and nothing blurred was ever put in front of it
  await expect.poll(() => page.getByTestId('page-1').locator('img').evaluateAll((els) => els.some((e) => (e as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(asked.slice(before)).not.toContain(`${next}:1`);
  expect((await api(`/api/progress/${next}`)).progress).toMatchObject({ page: 1, completed: false });
});

test('a chapter is fetched while the finger is still down', async ({ page, app }) => {
  const saga = await idOf('Paged Saga');
  const last = (await api(`/api/series/${saga.id}`)).chapter_list.at(-1).id;
  const asked = pagesAskedFor(page);
  await app.signIn();
  await page.goto(`/series/${saga.id}`);
  const row = page.getByTestId(`chapter-${last}`);
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => asked.some((a) => a.startsWith(`${last}:`))).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/series/${saga.id}$`)); // not opened yet
  await page.mouse.up();
  expect((await api(`/api/progress/${last}`)).progress).toBeNull();
});

/** The server no longer answers, though the app itself still opens (on a phone it always does). */
const noServer = (page: Page) => page.route('**/api/**', (route) => route.abort());
/** What the app keeps is written a moment after it arrived. */
const KEPT_MS = 1_500;

test('Home opens again on what it showed last, before the server answers and without it', async ({ page, app }) => {
  const saga = await idOf('Paged Saga');
  await api(`/api/progress/${saga.next.id}`, { method: 'PUT', body: { page: 1, pages: 4, offset: 0, completed: false } });
  await app.signIn();
  await expect(page.getByTestId('bookmark')).toBeVisible();
  await expect(page.getByTestId('new-on-server')).toBeVisible();
  const line = await page.getByTestId('home-line').textContent();
  await page.waitForTimeout(KEPT_MS);

  await noServer(page);
  await page.reload();
  await expect(page.getByTestId('bookmark')).toBeVisible();
  await expect(page.getByTestId('new-on-server')).toBeVisible();
  await expect(page.getByTestId('home-line')).toHaveText(line!);

  // with the server back, what changed there shows without asking
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await api(`/api/progress/${saga.next.id}`, { method: 'PUT', body: { page: 2, pages: 4, offset: 0, completed: false } });
  await page.reload();
  await expect(page.getByTestId('bookmark')).toContainText('page 3 of');
});

test('a series seen before opens without the server; signing out leaves nothing on the device', async ({ page, app }) => {
  await app.signIn();
  const saga = await idOf('Paged Saga');
  await page.goto(`/series/${saga.id}`);
  await expect(page.getByTestId('read-next')).toBeVisible();
  await page.waitForTimeout(KEPT_MS);
  await noServer(page);
  await page.reload();
  await expect(page.getByTestId('read-next')).toBeVisible();

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto('/');
  await app.nav.settings('account');
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('username')).toBeVisible();
  const left = () =>
    page.evaluate(
      () =>
        new Promise<number>((ok, no) => {
          const open = indexedDB.open('manhuareader-kept');
          open.onerror = () => no(open.error);
          open.onsuccess = () => {
            const n = open.result.transaction('answers').objectStore('answers').count();
            n.onsuccess = () => (open.result.close(), ok(n.result));
          };
        }),
    );
  await expect.poll(left).toBe(0);
});

/** Holds back what matches until `let go` is called: what is on the screen meanwhile is what the app knew. */
async function hold(page: Page, url: RegExp): Promise<() => void> {
  let go = () => {};
  const gate = new Promise<void>((r) => (go = r));
  await page.route(url, async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return go;
}

test('a series opens from a list with its title, cover and place at once; nothing moves when the rest arrives', async ({ page, app }) => {
  const saga = await idOf('Paged Saga');
  await app.signIn();
  await app.library.open('server');
  const go = await hold(page, new RegExp(`/api/series/${saga.id}$`));
  await page.getByTestId('library').getByTestId(`series-${saga.id}`).click();
  await expect(page.getByTestId('series-title')).toHaveText('Paged Saga');
  await expect(page.getByTestId('read-next')).toBeVisible();
  await expect(page.getByText('Opening the series')).toHaveCount(0);
  // (the title stands under or beside the cover: it moves when anything above it does)
  const title = await page.getByTestId('series-title').boundingBox();
  go();
  await expect(page.getByTestId(/^chapter-\d+$/).first()).toBeVisible();
  expect(await page.getByTestId('series-title').boundingBox()).toEqual(title);
});

test('a book opens from a list with its title at once', async ({ page, app }) => {
  await app.signIn();
  await app.library.open('server');
  const books = await api('/api/books');
  const book = books.find((b: { kind: string }) => b.kind === 'ebook');
  const go = await hold(page, new RegExp(`/api/books/${book.id}$`));
  const tile = page.getByTestId('library').getByTestId(`book-${book.id}`);
  await tile.scrollIntoViewIfNeeded();
  await tile.click();
  await expect(page.getByTestId('book-title')).toHaveText(book.title);
  await expect(page.getByTestId('book-open')).toBeVisible();
  go();
  await expect(page.getByTestId('book-file-0')).toBeVisible();
});

test('Home asks for one small answer, and the Library only for what changed', async ({ page, app }) => {
  const asked: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) asked.push(u.pathname + u.search);
  });
  const behind = page.waitForResponse((r) => r.url().includes('/api/library?'));
  await app.signIn();
  await expect(page.getByTestId('new-on-server')).toBeVisible();
  expect(asked.some((a) => a.startsWith('/api/home'))).toBe(true);
  expect(asked.filter((a) => /^\/api\/(books|continue|for-you)(\?|$)/.test(a))).toEqual([]);
  await behind;
  await page.waitForTimeout(KEPT_MS);

  // the next start: the kept list, and only the difference to it
  const saga = await idOf('Paged Saga');
  await api(`/api/shelf/${saga.id}`, { method: 'DELETE' });
  const difference = page.waitForResponse((r) => r.url().includes('/api/library?') && r.url().includes('since='));
  await page.reload();
  const body = await (await difference).json();
  expect(body.series.map((s: { id: number }) => s.id)).toEqual([saga.id]);
  await app.library.open('mine');
  await expect(app.library.tile('Paged Saga')).toHaveCount(0);
  await app.library.pickScope('server');
  await expect(app.library.tile('Paged Saga')).toBeVisible();
});
