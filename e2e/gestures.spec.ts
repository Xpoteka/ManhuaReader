/** Touch on a phone: pull to refresh, swiping sheets down, swiping Filter pages back. */
import { expect, test } from './support/fixtures';

test('pull to refresh on a phone: the main pages load again, under their own sign', async ({ page, app }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  // the Library's list is fetched behind Home a moment after it shows (1.46.0): not what a pull asks for
  const behind = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/library');
  await app.signIn();
  await behind;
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
    await app.nav.go(place);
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

test('sheets on a phone: the list scrolls inside, a short pull springs back, a swipe down closes', async ({ page, app }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await app.signIn();
  await app.library.open('server');
  await page.getByTestId('filters').click();
  const sheet = page.getByTestId('filter-sheet');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(400); // slid up
  const box = (await sheet.boundingBox())!;
  const x = box.x + box.width / 2;
  // a short pull on the title: the sheet goes back up and stays open
  await app.touch.swipe(x, box.y + 30, box.y + 80);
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
  await app.touch.swipe(x, small.y + small.height * 0.7, small.y + small.height * 0.3);
  await expect.poll(scrolled).toBeGreaterThan(0);
  expect(Math.round((await sheet.boundingBox())!.y)).toBe(Math.round(small.y));
  // a swipe down from the handle closes it
  await app.touch.swipe(x, small.y + 8, small.y + 400);
  await expect(sheet).toHaveCount(0);
  // so does the backdrop
  await page.getByTestId('sort').click();
  await expect(page.getByTestId('sort-sheet')).toBeVisible();
  await page.touchscreen.tap(200, 40);
  await expect(page.getByTestId('sort-sheet')).toHaveCount(0);
});

test('Filter pages on a phone: a swipe right goes back with the finger, a short one springs back', async ({ page, app }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await app.signIn();
  await app.library.open('server');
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
  const up = await app.touch.swipeX(y, home.x + 30, home.x + 130, { hold: true });
  expect((await sub.boundingBox())!.x).toBeGreaterThan(home.x + 60);
  await expect(page.getByTestId('filter-row-genres')).toHaveCount(1);
  await up(); // let go before a third of the way: back into place, still on Genres
  await page.waitForTimeout(500);
  expect(Math.round((await sub.boundingBox())!.x)).toBe(Math.round(home.x));
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await expect(page.getByTestId('filter-row-genres')).toHaveCount(0);
  // far enough: back on the first page
  await app.touch.swipeX(y, home.x + 20, home.x + home.width * 0.7);
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
  await expect(page.getByTestId('filter-row-genres')).toContainText('Any'); // the chips the finger crossed were not picked
  // a quick flick goes back too
  await page.getByTestId('filter-row-genres').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await page.waitForTimeout(400);
  await app.touch.swipeX(y, home.x + 20, home.x + 80, { steps: 3 });
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
  // up and down on a page is still the sheet's: a swipe down from the page's title closes the sheet
  await page.getByTestId('filter-row-genres').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('Genres');
  await page.waitForTimeout(400);
  const title = (await page.getByTestId('filter-page-title').boundingBox())!;
  await app.touch.swipe(title.x + 20, title.y + 10, title.y + 400);
  await expect(page.getByTestId('filter-sheet')).toHaveCount(0);
  // and it opens on its first page again
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-row-genres')).toBeVisible();
  await expect(page.getByTestId('filter-page-title')).toHaveCount(0);
});
