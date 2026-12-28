/** Reading a chapter: both modes, the exact place, the next chapter, progress and marks. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('read a webtoon chapter to the end, go on to the next, progress syncs', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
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

/** Progress is saved a moment after the last movement (progress.ts; e2e/saving.spec.ts measures it): polls wait longer. */
const SAVED = { timeout: 10_000 };

test('vertical mode: the exact place is kept, the edges do not turn, and scrolling goes on into the next chapter', async ({ page, app }) => {
  await app.signIn();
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
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.offset, SAVED).toBeCloseTo(0.37, 2);
  expect((await api(`/api/chapters/${ch1}`)).progress.page).toBe(1);
  // tapping the right edge only shows the menu: scrolling turns pages here
  const box = (await page.getByTestId('vertical-reader').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.95, box.y + box.height / 2);
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 4');
  expect(await app.reader.stripY()).toBe(y);
  // opening the chapter again puts the same line at the top
  await page.reload();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect.poll(() => app.reader.stripY()).toBe(y);
  // and scrolling on reaches the next chapter, which takes over the address and the progress
  await page.getByTestId('vertical-reader').evaluate((el, h) => (el.scrollTop += h * 4), pageHeight);
  await expect(page.getByTestId('page-1-0')).toBeVisible();
  await page.getByTestId('vertical-reader').evaluate((el, h) => (el.scrollTop += h), pageHeight);
  await expect(page).toHaveURL(new RegExp(`/read/${ch2}$`));
  await expect(page.getByTestId('page-indicator-small')).toHaveText(/^\d \/ 4$/);
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.completed, SAVED).toBe(true);
  await expect.poll(async () => (await api(`/api/chapters/${ch2}`)).progress?.page ?? -1, SAVED).toBeGreaterThanOrEqual(0);
});

test('paged mode: a long page scrolls inside before turning, and opens where it was left', async ({ page, app }) => {
  await app.signIn();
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
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.offset ?? 0, SAVED).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect.poll(inner).toBe(y);
  for (let i = 0; i < 12 && (await page.getByTestId('page-indicator').textContent()) === '1 / 3'; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 3');
});

test('paged mode: arrows, tapping the edge, and the saved page', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Paged Saga')).click();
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

test('paged mode: the window changing size never moves the page; after the end card comes the next chapter', async ({ page, app }, info) => {
  await app.signIn();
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

test('the progress bar: drag to a page, the number shows over the finger, and the bars stay', async ({ page, app }) => {
  await app.signIn();
  const saga = (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga');
  const [ch1] = (await api(`/api/series/${saga.id}`)).chapter_list.map((c: { id: number }) => c.id);
  await page.goto(`/read/${ch1}`);
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 5');
  const bar = page.getByRole('slider', { name: 'Page' });
  const drag = async (from: number, to: number, shows: string) => {
    const box = (await bar.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.mouse.move(box.x + box.width * from, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 5 });
    await expect(page.getByTestId('page-scrubber-label')).toHaveText(shows);
    await page.mouse.up();
    await expect(page.getByTestId('page-indicator')).toHaveText(shows); // there, and the bars are still on
  };
  await drag(0.02, 0.5, '3 / 5'); // in the strip
  await page.getByTestId('toggle-mode').click();
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('3 / 5');
  await drag(0.5, 0.75, '4 / 5'); // a page at a time
  await page.getByTestId('toggle-direction').click();
  await expect(page.getByTestId('page-indicator')).toHaveText('4 / 5');
  await drag(0.25, 0.98, '1 / 5'); // manga: the first page is on the right
  await bar.focus();
  await page.keyboard.press('ArrowLeft'); // one page on, not one for the bar and one for the reader
  await expect(page.getByTestId('page-indicator')).toHaveText('2 / 5');
});

test('mark read from the chapter menu and continue reading', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
  const s = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  const detail = await api(`/api/series/${s.id}`);
  const ch2 = detail.chapter_list[1].id;
  await page.getByTestId(`chapter-menu-${ch2}`).click();
  await page.getByTestId('mark-earlier').click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 3');
  await page.getByTestId('series-back').click();
  await app.library.open('mine');
  await expect(page.getByTestId('library').getByTestId(`series-${s.id}`)).toContainText('1 unread');
});

test('a long read in the vertical strip: chapters read long ago leave it, the place stays, and leaving is clean', async ({ page, app }) => {
  await app.signIn();
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const [ch1, , ch3] = (await api(`/api/series/${tower.id}`)).chapter_list.map((c: { id: number }) => c.id);
  await page.goto(`/read/${ch1}`);
  await expect(page.getByTestId('page-0')).toBeVisible();
  const strip = page.getByTestId('vertical-reader');
  // read on, chapter after chapter, into the third one
  for (let i = 0; i < 80 && !page.url().endsWith(`/read/${ch3}`); i++) {
    await strip.evaluate((el) => (el.scrollTop += 400));
    await page.waitForTimeout(100);
  }
  await expect(page).toHaveURL(new RegExp(`/read/${ch3}$`));
  const before = await page.getByTestId('page-indicator-small').textContent();
  const y = await app.reader.stripY();
  // a moment without scrolling: the first chapter leaves, the third is now the strip's second, at the same place
  await expect(page.locator('[data-testid^="page-2-"]')).toHaveCount(0, { timeout: 5_000 });
  await expect(page.locator('[data-testid^="page-1-"]').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator-small')).toHaveText(before!);
  await expect.poll(() => app.reader.stripY()).toBeLessThan(y);
  await expect(page).toHaveURL(new RegExp(`/read/${ch3}$`));
  // scrolling back up still reaches the chapter before
  await strip.evaluate((el) => (el.scrollTop = 0));
  await expect(page.getByTestId('page-0')).toBeVisible();
  // and closing the reader takes the pages off first, then leaves
  await page.getByTestId('page-0').click();
  await page.getByTestId('reader-close').click();
  await expect(page.getByTestId('reader')).toHaveCount(0);
});

test('how the reader starts is chosen by kind in Settings, and a series keeps its own switch', async ({ page, app }) => {
  await app.signIn();
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const paged = (await api('/api/library')).find((s: { title: string }) => s.title === 'Paged Saga');
  const towerCh = (await api(`/api/series/${tower.id}`)).chapter_list[0].id;
  const pagedCh = (await api(`/api/series/${paged.id}`)).chapter_list[0].id;
  // both seeded series are manhwa: vertical at first
  await app.nav.go('settings');
  await app.nav.go('settings');
  await expect(page.getByTestId('settings-reading')).toContainText('Manga right to left, manhwa and manhua vertical');
  await page.getByTestId('settings-reading').click();
  await page.getByTestId('start-manhwa-rtl').click();
  await page.goto(`/read/${towerCh}`);
  await expect(page.getByTestId('paged-reader')).toBeVisible();
  await expect(page.getByTestId('toggle-direction')).toHaveAttribute('aria-label', 'Right to left, change direction');
  // switched in the reader: this series only
  await page.getByTestId('toggle-direction').click();
  await expect(page.getByTestId('toggle-direction')).toHaveAttribute('aria-label', 'Left to right, change direction');
  await page.goto(`/read/${pagedCh}`);
  await expect(page.getByTestId('toggle-direction')).toHaveAttribute('aria-label', 'Right to left, change direction');
  await page.goto(`/read/${towerCh}`);
  await expect(page.getByTestId('toggle-direction')).toHaveAttribute('aria-label', 'Left to right, change direction');
});
