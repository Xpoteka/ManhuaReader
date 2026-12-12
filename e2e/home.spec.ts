/** Home: the rows, Continue, Discover, See more and an empty shelf. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('Home: rows lead to the right place, and the artwork opens all chapters', async ({ page, app }, info) => {
  const all = await api('/api/library');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const paged = all.find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${tower.id}`, { method: 'PUT' });
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  const ch2 = (await api(`/api/series/${tower.id}`)).chapter_list[1].id;
  await api(`/api/progress/${ch2}`, { method: 'PUT', body: { page: 1, completed: false } }); // part read, so Home has a Bookmark
  await app.signIn();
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
  await app.library.open('mine');
  await app.nav.tab('index').click();
  if (info.project.name === 'desktop') {
    // right after the tab switch the field can drop a fill, so type until it holds the words
    await expect(async () => {
      await page.getByTestId('home-search').fill('Paged');
      await expect(page.getByTestId('home-search')).toHaveValue('Paged', { timeout: 500 });
    }).toPass();
    await page.getByTestId('home-search').press('Enter');
    // the words are in the Library's own search field (1.15.0), on everything
    await expect(page.getByTestId('library-search')).toHaveValue('Paged');
    await expect(app.library.tile('Paged Saga')).toBeVisible();
    await expect(app.library.tile('Tower of Tests')).toHaveCount(0);
    await expect(app.library.line).toContainText('Everything');
    await page.getByTestId('search-clear').click(); // off again
    await expect(app.library.tile('Tower of Tests')).toBeVisible();
  } else {
    // the search icon opens the Library on everything, its search field out and ready to type in
    await page.getByTestId('home-search').click();
    await expect(page.getByTestId('library-search')).toBeFocused();
    await expect(app.library.line).toContainText('Everything');
    await page.getByTestId('library-search').fill('Paged');
    await expect(app.library.tile('Paged Saga')).toBeVisible();
    await expect(app.library.tile('Tower of Tests')).toHaveCount(0);
    await page.getByTestId('search-close').click(); // the search ends, the tab bar is back
    await expect(app.library.tile('Tower of Tests')).toBeVisible();
  }

  // the Bookmark's artwork opens the series with all its chapters, the Obi the page itself
  await app.nav.tab('index').click();
  await page.getByTestId('bookmark-series').click();
  await expect(page.getByTestId('series-title')).toBeVisible();
});

test('Home: one Continue row, the last open first, then series and books two to a column', async ({ page, app }) => {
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
  await app.signIn();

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

test('Discover is picked for the reader, says why, and learns from what was on screen and opened', async ({ page, app }) => {
  // a series not in My library and not started is something to discover
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  const picks = await api('/api/for-you?limit=20');
  expect(picks.series.length).toBeGreaterThan(0);
  const first = picks.series[0];
  await app.signIn();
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

test('See more opens the whole list, where a series can be added', async ({ page, app }) => {
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await app.signIn();
  await page.getByTestId('discover-more').click();
  await expect(page.getByTestId('more-discover')).toBeVisible();
  await expect(page.getByTestId('page-title').last()).toHaveText('Discover manhua');
  await page.getByTestId('more-discover').getByTestId(`toggle-library-${paged.id}`).click();
  await expect(page.getByTestId('more-toast')).toHaveText('Added to your library.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);
  await page.getByTestId('more-back').click();
  await expect(page.getByTestId('home')).toBeVisible();
});

test('See more on every row opens a page of its own, in the order of the row, and leaves the Library alone', async ({ page, app }) => {
  const all = await api('/api/library');
  const strip = all.find((x: { title: string }) => x.title === 'Long Strip');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const books: { id: number; kind: string; title: string; in_library: boolean }[] = await api('/api/books');
  for (const b of books) await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
  await app.signIn();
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
  await app.library.open('server');
  await expect(page.getByTestId('sort')).toContainText('A to Z');
});

test('an empty shelf: a welcome on Home, and Library points to everything', async ({ page, app }) => {
  for (const s of await api('/api/library')) await api(`/api/shelf/${s.id}`, { method: 'DELETE' });
  await app.signIn();
  await expect(page.getByTestId('page-title').first()).toHaveText('Welcome');
  await expect(page.getByTestId('new-on-server')).toContainText('Tower of Tests');
  await app.library.open('mine');
  await expect(page.getByTestId('library-empty')).toContainText('Nothing on your shelf yet');
  await page.getByTestId('empty-browse').click();
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
});
