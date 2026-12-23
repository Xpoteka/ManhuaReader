/**
 * End-to-end verification of Resilient Reading improvements (docs/resilient-reading-paper.md):
 * - Gutter-aligned tall-strip slicing + inline ThumbHash + exact (page, offset) restoration across reload
 * - 1-RTT MRPK Chapter Pack endpoint with HTTP Range mid-download resume
 * - Dark paper at night preference in Reading Settings
 */
import { expect, test } from './support/fixtures';
import { API, api, login } from './support/api';

const SAVED = { timeout: 10_000 };

test('tall webtoon strip: server serves slices, thumbhash, and pack_url; vertical scroll keeps exact place across reload', async ({ page, app }) => {
  await app.signIn();
  const strip = (await api('/api/library')).find((s: { title: string }) => s.title === 'Long Strip');
  const ch1 = (await api(`/api/series/${strip.id}`)).chapter_list[0].id;

  // Verify resilient server metadata (pack_url, inline thumbhash, tall-page slices)
  const detail = await api(`/api/chapters/${ch1}`);
  expect(detail.pack_url).toMatch(new RegExp(`^/api/chapters/${ch1}/pack\\?v=`));
  expect(detail.pages).toHaveLength(3);
  expect(typeof detail.pages[0].thumbhash).toBe('string');
  expect(detail.pages[0].thumbhash.length).toBeGreaterThan(8);
  expect(Array.isArray(detail.pages[0].slices)).toBe(true);
  expect(detail.pages[0].slices.length).toBeGreaterThanOrEqual(2);

  // Open in vertical mode and scroll partway through page 1 across slice boundaries
  await page.goto(`/read/${ch1}`);
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect(page.getByTestId('page-0')).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('1 / 3');

  const y = await page.getByTestId('vertical-reader').evaluate((el) => {
    const target = Math.round(el.scrollHeight * 0.45);
    el.scrollTop = target;
    return el.scrollTop;
  });
  expect(y).toBeGreaterThan(200);
  await expect(page.getByTestId('page-indicator-small')).toHaveText('2 / 3');

  // Wait for exact (page, offset) save, then reload and verify pixel-exact restoration across slices
  await expect.poll(async () => (await api(`/api/chapters/${ch1}`)).progress?.page, SAVED).toBe(1);
  await page.reload();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect.poll(async () => Math.abs((await app.reader.stripY()) - y)).toBeLessThanOrEqual(8);
});

test('chapter pack streams MRPK v1 and resumes cleanly via HTTP Range', async ({ app }) => {
  await app.signIn();
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const ch1 = (await api(`/api/series/${tower.id}`)).chapter_list[0].id;
  const token = await login();

  const packUrl = `${API}/api/chapters/${ch1}/pack?w=480&lite=1`;
  const fullRes = await fetch(packUrl, { headers: { Authorization: `Bearer ${token}` } });
  expect(fullRes.status).toBe(200);
  expect(fullRes.headers.get('content-type')).toBe('application/x-manhua-pack');
  expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
  const full = new Uint8Array(await fullRes.arrayBuffer());
  expect(String.fromCharCode(full[0], full[1], full[2], full[3])).toBe('MRPK');

  // Split transfer mid-stream and resume via HTTP Range
  const mid = Math.floor(full.byteLength / 2);
  const p1 = await fetch(packUrl, { headers: { Authorization: `Bearer ${token}`, Range: `bytes=0-${mid - 1}` } });
  const p2 = await fetch(packUrl, { headers: { Authorization: `Bearer ${token}`, Range: `bytes=${mid}-` } });
  expect(p1.status).toBe(206);
  expect(p2.status).toBe(206);
  const b1 = new Uint8Array(await p1.arrayBuffer());
  const b2 = new Uint8Array(await p2.arrayBuffer());
  expect(b1.byteLength + b2.byteLength).toBe(full.byteLength);
  const joined = new Uint8Array(full.byteLength);
  joined.set(b1, 0);
  joined.set(b2, b1.byteLength);
  expect(Buffer.compare(joined, full)).toBe(0);
});

test('reading settings: dark paper at night toggles cleanly and persists across reload', async ({ page, app }) => {
  await app.signIn();
  await app.nav.go('settings');
  await page.getByTestId('settings-reading').click();
  const sw = page.getByTestId('pref-dark-paper');
  await expect(sw).toBeVisible();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(page.getByTestId('pref-dark-paper')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('pref-dark-paper').click();
  await expect(page.getByTestId('pref-dark-paper')).toHaveAttribute('aria-checked', 'false');
});
