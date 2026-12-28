/** The Library: My library and everything, 18+, search, sort and filters. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('18+ series disappear when the server default hides them', async ({ page, app }) => {
  await app.signIn();
  await expect(await app.library.onServer('Night Garden')).toBeVisible();
  await api('/api/settings', { method: 'PUT', body: { show_adult_default: false } });
  await page.reload();
  await expect(app.library.line).toContainText('Everything'); // the Library keeps the choice
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Night Garden')).toHaveCount(0);
});

test('holding a place in the sidebar or the menu shows or hides 18+ from anywhere (1.30.0)', async ({ page, app }, info) => {
  // a long press, not a click (a click on a place still just goes there): a finger on phones, the mouse beside the sidebar
  const hold = async (testID: string) => {
    const box = (await page.getByTestId(testID).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (info.project.name === 'phone') return app.touch.hold(x, y);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
  };
  await app.signIn();
  await expect(await app.library.onServer('Night Garden')).toBeVisible();
  await expect(page.getByTestId('filter-sheet')).toHaveCount(0); // gone down, not over the tab bar
  await app.nav.open(); // phones: the places are in the burger menu's drawer (1.33.0)
  await hold('nav-calendar');
  await expect(page.getByTestId('adult-toast')).toHaveText('18+ series are hidden.');
  await expect(app.library.tile('Night Garden')).toHaveCount(0); // still the Library: holding went nowhere
  expect((await api('/api/me')).show_adult).toBe(false);
  await hold('nav-settings');
  await expect(page.getByTestId('adult-toast')).toHaveText('18+ series are shown.');
  await expect(app.library.tile('Night Garden')).toBeVisible();
  expect((await api('/api/me')).show_adult).toBe(true);
});

test('my library and the server library are separate; series can be added and removed', async ({ page, app }) => {
  const paged = (await api('/api/library')).find((x: { title: string }) => x.title === 'Paged Saga');
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await app.signIn();
  await app.library.open('mine');
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Paged Saga')).toHaveCount(0);

  // everything on the server, with a Seal on each tile to add it to my library
  await app.library.pickScope('server');
  await expect(app.library.tile('Paged Saga')).toBeVisible();
  await page.getByTestId(`toggle-library-${paged.id}`).click();
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);

  await app.library.pickScope('mine');
  await expect(app.library.tile('Paged Saga')).toBeVisible();

  // a Seal pressed by mistake takes nothing out: it asks first (1.45.0)
  await page.getByTestId(`toggle-library-${paged.id}`).click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Paged Saga leaves your library.');
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
  await expect(app.library.tile('Paged Saga')).toBeVisible();
  expect((await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).toContain(paged.id);
  // with a yes it is gone
  await page.getByTestId(`toggle-library-${paged.id}`).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('library-toast')).toHaveText('Removed from your library. Your place is kept.');
  await expect(app.library.tile('Paged Saga')).toHaveCount(0);
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).not.toContain(paged.id);
  await api(`/api/shelf/${paged.id}`, { method: 'PUT' });
  await page.reload();

  // and out again from the series page, which asks too
  await app.library.tile('Paged Saga').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/In my library/);
  await page.getByTestId('toggle-library').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('toggle-library')).toHaveText(/Add to library/);
  await expect(page.getByTestId('series-toast')).toHaveText('Removed from your library. Your place is kept.');
  await expect.poll(async () => (await api('/api/library?scope=mine')).map((x: { id: number }) => x.id)).not.toContain(paged.id);
});

test('search: the navigation opens it in the Library, where it works with the filters and the sort', async ({ page, app }, info) => {
  const phone = info.project.name === 'phone';
  const all = await api('/api/library');
  const tower = all.find((x: { title: string }) => x.title === 'Tower of Tests');
  const paged = all.find((x: { title: string }) => x.title === 'Paged Saga');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // all read
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await app.signIn();
  await app.library.open('mine');
  await app.nav.go('index');
  const titles = () =>
    page
      .getByTestId('library')
      .locator('[data-testid^="series-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')?.replace(/, Comic$/, '')));

  // from any main screen: no page of its own, the Library as it was left, with its search field ready
  await page.getByTestId('nav-search').click();
  const field = page.getByTestId('library-search');
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/library/);
  await expect(app.library.line).toContainText('My library');
  // phones: the field is a capsule at the bottom (1.21.0), under the website's top bar (1.33.0; the apps'
  // floating tab bar fades away under it); wide screens: in the header, the sidebar stays
  await expect(page.getByTestId('search-bar')).toHaveCount(phone ? 1 : 0);
  await expect(page.getByTestId('tab-bar-away')).toHaveCount(0);
  await expect(page.getByTestId(phone ? 'nav-top-bar' : 'nav-sidebar')).toBeVisible();

  // every word of it, in any order, and the line under the title says where it looked
  await field.fill('tests tower');
  await expect.poll(titles).toEqual(['Tower of Tests']);
  await expect(app.library.line).toHaveText('“tests tower” in My library, 1 found');

  // it searches the library that shows; what the rest of the server has is one press away
  await field.fill('paged saga'); // 'paged' alone also finds the book Night Pages, a letter off
  await expect(page.getByTestId('no-match')).toContainText('The rest of the server has 1');
  await page.getByTestId('search-everything').click();
  await expect.poll(titles).toEqual(['Paged Saga']);
  await expect(app.library.line).toContainText('Everything');
  // a typo or two still finds it (1.32.0)
  await field.fill('pagd sgaa');
  await expect.poll(titles).toEqual(['Paged Saga']);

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
  // ... and what the filter hides is counted, one press from showing (1.50.0): never "Ask for" what is here
  await expect(page.getByTestId('search-unfiltered')).toHaveText('3 found without filters');
  await field.fill('tower of tests');
  await expect(page.getByTestId('no-match')).toContainText('Your filters hide what this search finds.');
  await expect(page.getByTestId('no-match-ask')).toHaveCount(0);
  await page.getByTestId('search-unfiltered').click();
  await expect.poll(titles).toEqual(['Tower of Tests']);
  await expect(page.getByTestId('filters')).toHaveText('Filter');
  // what is nowhere on the server can be asked for
  await field.fill('zzyzx nowhere');
  await expect(page.getByTestId('no-match-ask')).toBeVisible();
  await field.fill('writer');
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-unread').click();
  await page.getByTestId('filters-done').click();
  // ... and in the order of the sort
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-chapters').click();
  await expect.poll(titles).toEqual(['Paged Saga', 'Night Garden']);

  // a series opens from the results, and the search is still there on the way back
  await app.library.tile('Paged Saga').click();
  await expect(page.getByTestId('series-title')).toHaveText('Paged Saga');
  await page.goBack();
  await expect(field).toHaveValue('writer');
  await expect.poll(titles).toEqual(['Paged Saga', 'Night Garden']);

  // the search ends: the filter and the sort stay
  await page.getByTestId(phone ? 'search-close' : 'search-clear').click();
  await expect.poll(titles).toEqual(['Long Strip', 'Paged Saga', 'Night Garden']);
  await expect(app.library.line).toContainText(/^11 of 12 on /); // the count follows the filter (1.50.0)
  await expect(page.getByTestId('search-bar')).toHaveCount(0);
  await expect(page.getByTestId('tab-bar-away')).toHaveCount(0);
  await app.nav.open();
  await expect(app.nav.tab('library')).toHaveAttribute('aria-selected', 'true');
  if (phone) await page.getByTestId('nav-menu-close').click();
  await expect(page.getByTestId('filters')).toContainText('Filter, 1');
  if (!phone) await expect(page.getByTestId('active-unread')).toBeVisible();
  else await expect(page.getByTestId('active-filters')).toHaveCount(0); // phones: no chips on the screen
  await app.library.filterOff(info, 'unread');
  await page.getByTestId('sort').click();
  await page.getByTestId('sort-title').click();

  // an old link to the search page lands in the Library, with its words
  await page.goto('/search?q=strip');
  await expect(page.getByTestId('library-search')).toHaveValue('strip');
  await expect.poll(titles).toEqual(['Long Strip']);
});

test('Sort and Filter: a drawer wherever the tab bar shows, a panel only beside the sidebar', async ({ page, app }, info) => {
  await app.signIn();
  await app.library.open('server');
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

test('Library: sort, filters and the quick 18+ switch', async ({ page, app }, info) => {
  const tower = (await api('/api/library')).find((x: { title: string }) => x.title === 'Tower of Tests');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // all read
  await app.signIn();
  await app.library.open('server');
  await expect(app.library.tile('Night Garden')).toBeVisible();
  // only Sort and Filter on the page; the quick 18+ switch is in Filter, hides 18+ at once and says so
  await expect(page.getByTestId('adult-chip')).toHaveCount(0);
  await expect(page.getByTestId('sort-direction')).toHaveCount(0);
  await page.getByTestId('filters').click();
  await page.getByTestId('adult-chip').click();
  await expect(page.getByTestId('adult-toast')).toHaveText('18+ series are hidden.');
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Night Garden')).toHaveCount(0);
  expect((await api('/api/me')).show_adult).toBe(false);
  await page.getByTestId('filters').click();
  await page.getByTestId('adult-chip').click();
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Night Garden')).toBeVisible();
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
  await expect(app.library.tile('Paged Saga')).toBeVisible();
  await expect(app.library.tile('Tower of Tests')).toHaveCount(0); // all read
  await expect(page.getByTestId('filters')).toContainText('Filter, 2');
  if (info.project.name === 'desktop') {
    // wide screens: each filter that is on is a chip beside the toolbar, which turns it off again
    await page.getByTestId('active-media-comics').click();
    await page.getByTestId('active-unread').click();
  } else {
    // phones have no room for chips (1.15.0): the Filter sheet says what is on, and clears it
    await app.library.filterOff(info, '', { page: 'media', value: 'Manhua' });
  }
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  const titles = () =>
    page
      .getByTestId('library')
      .locator('[data-testid^="series-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')?.replace(/, Comic$/, '')));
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
  await app.library.filterOff(info, 'staff-Artist B', { page: 'staff', value: 'Artist B' });
  await expect(app.library.tile('Paged Saga')).toBeVisible();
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
  await expect(app.library.line).toContainText('Everything');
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

test('Only 18+ shows nothing else, and is off while 18+ is hidden (1.45.0)', async ({ page, app }) => {
  await app.signIn();
  await app.library.open('mine');
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await page.getByTestId('filters').click();
  await page.getByTestId('filter-adult-only').click();
  await expect(page.getByTestId('filters-done')).toHaveText('Show 1');
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Night Garden')).toBeVisible();
  await expect(app.library.tile('Tower of Tests')).toHaveCount(0);
  await expect(page.getByTestId('filters')).toContainText('Filter, 1');
  // hiding 18+ brings the rest back instead of an empty page
  await page.getByTestId('filters').click();
  await page.getByTestId('adult-chip').click();
  await expect(page.getByTestId('filter-adult-only')).toHaveCount(0);
  await page.getByTestId('filters-done').click();
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Night Garden')).toHaveCount(0);
});

test('Started lists what I began to read, in my library or not (1.45.0)', async ({ page, app }) => {
  const all = await api('/api/library');
  const of = (title: string) => all.find((x: { title: string }) => x.title === title);
  const [tower, paged] = [of('Tower of Tests'), of('Paged Saga')];
  await app.signIn();
  await app.library.open('server');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } });
  await api('/api/progress', { method: 'POST', body: { series_id: paged.id } });
  await api(`/api/shelf/${paged.id}`, { method: 'DELETE' });
  await page.reload();
  await page.getByTestId('filters').click();
  await page.getByTestId('scope-started').click();
  await page.getByTestId('filters-done').click();
  await expect(app.library.line).toContainText('What you started');
  await expect(app.library.tile('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Paged Saga')).toBeVisible(); // not in my library
  await expect(app.library.tile('Long Strip')).toHaveCount(0); // in my library, never opened
});
