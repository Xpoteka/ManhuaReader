/** With ManhuaScraper connected: what is coming, and asking for a series or a book. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('with ManhuaScraper connected: what is still coming on a series page, and the requests page', async ({ page, app }) => {
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
  await expect(page.getByTestId('series-scraper')).toContainText('1 chapter not found on any site yet');
  await expect(page.getByTestId('series-scraper')).toContainText('Next: chapter 4');
  await page.getByTestId('series-back').click();
  await page.getByTestId('ask-for-series').click();
  await expect(page.getByTestId('requests-title')).toBeVisible();
  await expect(page.getByTestId('discover-search')).toBeVisible();
});

test('asking: a series from every site ManhuaScraper uses, a book from Chaptarr once it is connected', async ({ page, app }) => {
  const DEX_ONLY = 'aaaaaaaa-0000-4000-8000-000000000002';
  const clear = async () => {
    await api('/api/settings', { method: 'PUT', body: { chaptarr_url: '' } });
    for (const r of (await api('/api/requests')).requests) await api(`/api/requests/${r.id}`, { method: 'DELETE' });
  };
  await clear();
  try {
    await app.signIn();
    await app.library.open('server');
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
    await page.getByTestId('chaptarr-url').fill(`http://127.0.0.1:${process.env.CHAPTARR_PORT ?? 8789}`);
    await page.getByTestId('chaptarr-key').fill('e2e-chaptarr-key');
    await page.getByTestId('chaptarr-save').click();
    await expect(page.getByTestId('chaptarr-message')).toContainText('Connected to Chaptarr');
    const german = page.getByTestId('book-language-de');
    await german.click();
    await expect(german).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('book-language-any').click();
    await expect(german).toHaveAttribute('aria-checked', 'false');
    const whole = page.getByTestId('whole-author');
    await expect(whole).toHaveAttribute('aria-checked', 'false');
    await whole.click();
    await expect(whole).toHaveAttribute('aria-checked', 'true');
    await whole.click();
    await expect(whole).toHaveAttribute('aria-checked', 'false');
    await page.goBack();
    await expect(page.getByTestId('requests-title')).toBeVisible();
    await page.getByTestId('ask-kind-audiobook').click();
    await expect(page.getByTestId('discover-sources')).toHaveText('Looks in Chaptarr.');
    await page.getByTestId('discover-search').fill('orchard');
    await page.getByTestId('discover-go').click();
    await expect(page.getByTestId('found-hc:501')).toContainText('Mira Vale, 2024');
    await expect(page.getByTestId('found-hc:503')).toBeVisible();
    await expect(page.getByTestId('found-hc:502')).toHaveCount(0); // a study guide
    // several books in one: last, and it says so
    await expect(page.getByTestId('bundle-hc:504')).toContainText('Several books in one');
    await expect(page.getByTestId('bundle-hc:501')).toHaveCount(0);
    await expect(page.getByTestId('discover-results').locator('[data-testid^="found-"]').last()).toHaveAttribute('data-testid', 'found-hc:504');
    await page.getByTestId('ask-hc:501').click();
    await expect(page.getByTestId('request-toast').last()).toContainText('The Glass Orchard by Mira Vale is sent to Chaptarr');
    expect((await api('/api/requests')).requests.map((r: { indexer: string; status: string }) => [r.indexer, r.status])).toContainEqual([
      'chaptarr-audiobook',
      'approved',
    ]);

    // when Chaptarr looked in vain, the page says so instead of "Downloading"
    await page.route('**/api/requests', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      for (const r of body.requests) if (r.kind === 'audiobook') r.missing = true;
      await route.fulfill({ response: res, json: body });
    });
    await page.reload();
    const id = (await api('/api/requests')).requests.find((r: { kind: string }) => r.kind === 'audiobook').id;
    await expect(page.getByTestId(`request-${id}`)).toContainText('Nothing found yet');
    await expect(page.getByTestId(`missing-${id}`)).toContainText('every day');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await clear();
  }
});
