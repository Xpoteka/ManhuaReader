/** A series page: chapters, About (details, tags, people), marking, my status. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('a series page: the bar stays off the banner, chapters first, the rest under About', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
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

test('About: details on every screen, tags open the Library, people have pages with their works', async ({ page, app }, info) => {
  await app.signIn();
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
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Paged Saga')).toBeVisible();
  await expect(app.library.tile('Long Strip')).toHaveCount(0);
  await app.library.filterOff(info, 'tag-Action', { page: 'tags', value: 'Action' }); // off again
  await expect(app.library.tile('Long Strip')).toBeVisible();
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

test('a long list: go to a chapter by its number, and to where the reader is', async ({ page, app }) => {
  // the server's answer with 300 chapters, so that no other test gets a longer library
  await page.route(/\/api\/series\/\d+(\?|$)/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const one = body.chapter_list?.[0];
    if (!one || body.title !== 'Paged Saga') return route.fulfill({ response: res });
    const chapter_list = Array.from({ length: 300 }, (_, i) => ({ ...one, id: 5000 + i, number: i + 1, label: `Chapter ${i + 1}`, title: null, volume: i < 200 ? String(Math.floor(i / 10) + 1) : null, progress: null }));
    return route.fulfill({ response: res, json: { ...body, chapters: 300, chapter_list, next: chapter_list[41] } });
  });
  await app.signIn();
  await (await app.library.onServer('Paged Saga')).click();
  await page.getByTestId('jump-chapters').click();
  await page.getByTestId('jump-number').fill('157');
  await expect(page.getByTestId('jump-go')).toHaveText('Go to Chapter 157');
  await page.getByTestId('jump-number').press('Enter');
  await expect(page.getByTestId('jump-sheet')).toBeHidden();
  await expect(page.getByTestId('chapter-5156')).toBeInViewport();
  await page.getByTestId('jump-chapters').click(); // the tabs stay on screen
  await page.getByTestId('jump-number').fill('x');
  await expect(page.getByTestId('jump-go')).toBeDisabled();
  await page.getByTestId('jump-here').click();
  await expect(page.getByTestId('chapter-5041')).toBeInViewport();
});

test('mark a whole series as read, after saying yes', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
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

test('my status: set on the series page, and the Library filters by it', async ({ page, app }, info) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api(`/api/shelf/${tower.id}`, { method: 'PUT' });
  await app.signIn();
  await app.library.open('mine');
  await app.library.tile('Tower of Tests').click();
  await expect(page.getByTestId('my-status')).toBeVisible();
  await page.getByTestId('my-status').click();
  await page.getByTestId('my-status-dropped').click();
  await expect(page.getByTestId('my-status')).toHaveText(/Dropped/);
  await expect.poll(async () => (await api(`/api/series/${tower.id}`)).my_status).toBe('dropped');

  await page.goBack();
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  // My status has its own page in the Filter sheet (1.14.0)
  await page.getByTestId('filters').click();
  await expect(page.getByTestId('filter-mine-dropped')).toHaveCount(0);
  await page.getByTestId('filter-row-mine').click();
  await expect(page.getByTestId('filter-page-title')).toHaveText('My status');
  await page.getByTestId('filter-mine-dropped').click();
  await page.getByTestId('filter-back').click();
  await expect(page.getByTestId('filter-row-mine')).toContainText('Dropped');
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(page.getByTestId('library').locator('[data-testid^="series-"]')).toHaveCount(1);
  await app.library.filterOff(info, 'm-dropped', { page: 'mine', value: 'Dropped' });
  await expect(page.getByTestId('active-filters')).toHaveCount(0);
  await expect(page.getByTestId('filters')).toHaveText('Filter');
  await api(`/api/shelf/${tower.id}/status`, { method: 'PUT', body: { status: 'reading' } });
});
