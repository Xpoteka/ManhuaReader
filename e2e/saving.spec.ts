/** Saving where the reader is: how soon it is on the server, and that the place is never lost (1.43.2). */
import { expect, type Page, test } from './support/fixtures';
import { api } from './support/api';

/** What "at once" means here (ms): from the action to the server having it, or the screen showing it. */
const AT_ONCE = 500;

const seriesNamed = async (title: string) => {
  const s = (await api('/api/library')).find((x: { title: string }) => x.title === title);
  return { id: s.id as number, chapters: (await api(`/api/series/${s.id}`)).chapter_list.map((c: { id: number }) => c.id) as number[] };
};

/** Every PUT of a place, answered: when it was, and what it said. */
function saves(page: Page) {
  const out: { at: number; chapter: number; body: { page: number; completed: boolean | null } }[] = [];
  page.on('response', (r) => {
    const m = /\/api\/progress\/(\d+)$/.exec(r.url());
    if (m && r.request().method() === 'PUT' && r.ok()) out.push({ at: Date.now(), chapter: Number(m[1]), body: r.request().postDataJSON() });
  });
  return out;
}

const toEnd = async (page: Page) => {
  await page.getByTestId('vertical-reader').evaluate((el) => {
    const h = (el.querySelector('[data-testid=page-0]') as HTMLElement).getBoundingClientRect().height;
    el.scrollTop = h * 4 - el.clientHeight + 100;
  });
};

test('a place and a finished chapter are on the server within half a second', async ({ page, app }) => {
  const saved = saves(page);
  await app.signIn();
  const { chapters } = await seriesNamed('Tower of Tests');
  await page.goto(`/read/${chapters[0]}`);
  await expect(page.getByTestId('page-0')).toBeVisible();
  await page.waitForTimeout(1_000); // the opening place has gone out

  let from = Date.now();
  await page.getByTestId('vertical-reader').evaluate((el) => (el.scrollTop = 700));
  await expect.poll(() => saved.filter((s) => s.at > from && s.body.page >= 0).length, { intervals: [20] }).toBeGreaterThan(0);
  const place = saved.find((s) => s.at > from)!.at - from;

  from = Date.now();
  await toEnd(page);
  await expect.poll(() => saved.some((s) => s.chapter === chapters[0] && s.body.completed), { intervals: [20] }).toBe(true);
  const finished = saved.find((s) => s.chapter === chapters[0] && s.body.completed)!.at - from;
  console.log(`saved on the server: place ${place} ms, finished ${finished} ms`);
  expect(place).toBeLessThan(AT_ONCE);
  expect(finished).toBeLessThan(AT_ONCE);
  expect((await api(`/api/chapters/${chapters[0]}`)).progress.completed).toBe(true);
});

test('the series page shows a finished chapter as read at once, even while the server has not answered', async ({ page, app }) => {
  await app.signIn();
  const { id } = await seriesNamed('Tower of Tests');
  await page.goto(`/series/${id}`);
  await page.getByTestId('read-next').click();
  await expect(page.getByTestId('page-0')).toBeVisible();
  await page.route('**/api/progress/*', async (route) => {
    await new Promise((r) => setTimeout(r, 4_000));
    await route.continue().catch(() => {});
  });
  await toEnd(page);
  await expect(page.getByTestId('end-card').first()).toContainText('Chapter 1, read');
  // the browser has told the reader about the jump to the end (the card is drawn before that)
  await expect(page.getByTestId('page-indicator-small')).toHaveText('4 / 4');
  await page.goBack();
  const from = Date.now();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 2', { timeout: 2_000 });
  console.log(`shown as read ${Date.now() - from} ms after going back`);
  // and it stays so once the server has answered and the page has loaded again
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId('read-next')).toContainText('Chapter 2');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the place survives a server that is away, and a changed setting never goes back to the start', async ({ page, app }) => {
  await app.signIn();
  const { chapters } = await seriesNamed('Tower of Tests');
  await page.route('**/api/progress/*', (route) => route.abort());
  await page.goto(`/read/${chapters[0]}`);
  await expect(page.getByTestId('page-0')).toBeVisible();
  await page.getByTestId('vertical-reader').evaluate((el) => {
    const h = (el.querySelector('[data-testid=page-0]') as HTMLElement).getBoundingClientRect().height;
    el.scrollTop = Math.round(h * 2.4);
  });
  await expect(page.getByTestId('page-indicator-small')).toHaveText('3 / 4');
  const y = await app.reader.stripY();
  await page.waitForTimeout(AT_ONCE); // on the device by now
  await page.reload();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect.poll(() => app.reader.stripY()).toBe(y);
  // to pages and back: the same page, although the server never heard of it
  await page.getByTestId('toggle-mode').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await page.waitForTimeout(AT_ONCE);
  await expect(page.getByTestId('page-indicator')).toHaveText('3 / 4');
  // back online: the next start sends it
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto('/');
  await expect.poll(async () => (await api(`/api/chapters/${chapters[0]}`)).progress?.page).toBe(2);
});
