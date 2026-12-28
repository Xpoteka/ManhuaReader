/** Books and audiobooks: in the Library, reading an EPUB, the mini player, the text to read along. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('books: mixed into the Library, an EPUB keeps its place, an audiobook keeps playing in the mini player', async ({ page, app }, info) => {
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  const epub = books.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles')!;
  const audio = books.find((b) => b.kind === 'audiobook' && b.title === 'A Parade of Horribles')!;
  await app.signIn();
  await app.library.open('server');
  // one list: series and books together, no switch; the Media filter narrows it
  await expect(page.getByTestId('kind-ebook')).toHaveCount(0);
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('library').getByTestId(`book-${epub.id}`)).toBeVisible();
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-row-media').click();
  await page.getByTestId('filter-media-ebook').click();
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Tower of Tests')).toHaveCount(0);
  await expect(page.getByTestId('library').getByTestId(`book-${audio.id}`)).toHaveCount(0);
  await app.library.filterOff(info, 'media-ebook', { page: 'media', value: 'Books' });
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
  await expect(app.library.tile('Tower of Tests')).toHaveCount(0);
  await expect(page.getByTestId('library').getByTestId(`book-${epub.id}`)).toBeVisible();
  await page.getByTestId('library').getByTestId(`book-${carl.id}`).click();
  await page.getByTestId('book-open').click();
  await expect(page.getByTestId('player-chapter')).toBeVisible();
  await expect(page.getByTestId('player-time')).not.toHaveText('0:00', { timeout: 15_000 });
  await page.getByTestId('player-back').click();
  await page.getByTestId('book-back').click(); // back to the Library, the search as it was
  await expect(page.getByTestId('library-search')).toHaveValue('dinniman');
  await page.getByTestId(info.project.name === 'phone' ? 'search-close' : 'search-clear').click();
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId('mini-close').click();
  await expect(page.getByTestId('mini-player')).toHaveCount(0);
});

test('audiobooks: the text to read along, and the mini player on every screen while a book plays', async ({ page, app }, info) => {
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

  await app.signIn();
  await app.library.open('server');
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
  await app.library.tile('Tower of Tests').click();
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

test('formats: covers say what they open, and the comic and the book of one title lead to each other', async ({ page, app }) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  const book = (await api('/api/books')).find((x: { kind: string }) => x.kind === 'ebook');
  await page.route(`**/api/series/${tower.id}`, async (r) => {
    const res = await r.fetch().catch(() => null);
    if (res) await r.fulfill({ response: res, json: { ...(await res.json()), books: [book] } });
  });
  await page.route(`**/api/books/${book.id}`, async (r) => {
    const res = await r.fetch().catch(() => null);
    if (res) await r.fulfill({ response: res, json: { ...(await res.json()), comics: [tower] } });
  });
  await app.signIn();
  await app.library.onServer('Tower of Tests');
  await expect(page.getByTestId(`series-${tower.id}`).first().getByTestId('format-comics')).toBeVisible();
  await page.goto(`/series/${tower.id}`);
  await page.getByTestId('tab-about').click();
  await page.getByTestId('also-as').getByTestId(`book-${book.id}`).click();
  await expect(page).toHaveURL(new RegExp(`/book/${book.id}`));
  await page.getByTestId('also-comic').getByTestId(`series-${tower.id}`).click();
  await expect(page).toHaveURL(new RegExp(`/series/${tower.id}`));
});

test('an ebook\'s bars and menu have the colours of its page, whatever the app has (1.51.0)', async ({ page, app }) => {
  const epub = (await api('/api/books')).find((b: { kind: string; title: string }) => b.kind === 'ebook' && b.title === 'A Parade of Horribles');
  await page.emulateMedia({ colorScheme: 'light' });
  await app.signIn();
  await page.goto(`/book/read/${epub.id}`);
  const ground = (id: string) =>
    page.getByTestId(id).evaluate((el) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
      }
      return null;
    });
  const look = page.getByTestId('look-sheet');
  await page.getByTestId('reader-look').click();
  await page.getByTestId('theme-night').click();
  await expect.poll(() => ground('reader-back')).toBe('rgb(0, 0, 0)');
  await expect.poll(() => ground('font-size')).toMatch(/^rgb\(2\d, 2\d, 2\d\)$/);
  await expect(page.getByTestId('font-size')).toHaveCSS('color', /^rgb\(23\d, 22\d, 2[12]\d\)$/);
  await page.getByTestId('theme-sepia').click();
  await expect.poll(() => ground('reader-back')).toMatch(/^rgb\(24\d, 23\d, 21\d\)$/);
  await page.getByTestId('theme-paper').click();
  await expect.poll(() => ground('reader-back')).toMatch(/^rgb\(25\d, 2[45]\d, 24\d\)$/);
  // (react-native-web hears Escape once the panel has faded in)
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(look).toBeHidden({ timeout: 600 });
  }).toPass();
});
