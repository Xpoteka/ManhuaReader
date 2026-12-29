/** The calendar agenda, and signing out. */
import { api } from './support/api';
import { expect, test } from './support/fixtures';

test('calendar: one agenda, what arrived above Today and what is coming below it, and signing out', async ({ page, app }) => {
  const all = (await api('/api/library')) as { id: number; title: string; in_library: boolean }[];
  await api(`/api/shelf/${all.find((x) => x.title === 'Tower of Tests')!.id}`, { method: 'PUT' });
  await app.signIn();
  await app.nav.go('calendar');
  const agenda = page.getByTestId('calendar');
  // it starts with my library (1.50.0), and says what comes next above the list
  await expect(page.getByTestId('calendar-mine')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('calendar-next')).toContainText('Next: Tower of Tests, Chapter 4, ');
  await expect(agenda).toContainText('Chapter 4');
  await expect(agenda).not.toContainText('Not Here Yet');
  await page.getByTestId('calendar-next').click();
  await expect(agenda.getByText('Chapter 4', { exact: true })).toBeInViewport();
  // the whole server
  await page.getByTestId('calendar-server').click();
  await expect(page.getByTestId('calendar-server')).toHaveAttribute('aria-selected', 'true');
  // Today: what this server got today (the seed's chapters came 13 hours apart, so how many of them
  // fall on today depends on the time the test runs: only the newest is sure to)
  const today = page.getByTestId('agenda-day-today');
  await expect(today).toContainText('Today');
  // ("Chapter 3", or "Chapters 2 and 3" when both came today)
  await expect(today.getByTestId(/^arrived-/).filter({ hasText: 'Tower of Tests' })).toContainText(/Chapter 3|Chapters [\d.]+ (and|to) 3/);
  // one row per series a day, however many chapters it got that day
  for (const day of await page.getByTestId(/^agenda-day-/).all()) {
    expect(
      await day
        .getByTestId(/^arrived-/)
        .filter({ hasText: 'Tower of Tests' })
        .count(),
    ).toBeLessThanOrEqual(1);
  }
  // below Today: what ManhuaScraper expects, also for series not in my library or not here at all
  await expect(agenda).toContainText('Chapter 4');
  await expect(agenda).toContainText('Not Here Yet');
  await expect(agenda).toContainText('On a break');
  // the whole history is here, so the top says so
  await expect(page.getByTestId('agenda-start')).toHaveText('Nothing came in before this.');
  await page.getByTestId('agenda-today').click();
  await expect(today).toBeInViewport();
  // the old Updates address lands on the agenda
  await page.goto('/updates?scope=mine');
  await expect(page.getByTestId('agenda-day-today')).toBeVisible();
  await app.nav.settings('account');
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
});

test('calendar: the other choice opens on its own Today, not on the place of the one before (1.51.1)', async ({ page, app }) => {
  // my library has weeks of chapters above Today, the whole server has next to nothing, and takes a moment
  const group = (n: number, at: string, title: string) => {
    const chapter = { id: 9000 + n, number: n, title: null, volume: null, label: `Chapter ${n}`, pages: 3, published_at: null };
    return { series_id: 9000 + n, series_title: title, cover: '/api/series/1/cover', poster: null, adult: false, in_library: true, at, count: 1, first: chapter, last: chapter, unread: 1 };
  };
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString();
  await page.route('**/api/releases?*', async (route) => {
    const mine = new URL(route.request().url()).searchParams.get('scope') === 'mine';
    if (!mine) await new Promise((r) => setTimeout(r, 700));
    const days = Array.from({ length: mine ? 13 : 2 }, (_, i) => i + 1).map((back) => ({
      day: day(back).slice(0, 10),
      items: Array.from({ length: mine ? 12 : 1 }, (_, i) => group(back * 100 + i, day(back), mine ? 'From my library' : 'From the server')),
    }));
    await route.fulfill({ json: { days, more: false, before: null } });
  });
  await app.signIn();
  await app.nav.go('calendar');
  const agenda = page.getByTestId('calendar');
  const today = page.getByTestId('agenda-day-today');
  await page.getByTestId('calendar-mine').click();
  await expect(today).toBeInViewport();

  await page.getByTestId('calendar-server').click();
  // nothing of the other choice stands under this one while it loads
  await expect(page.getByTestId('calendar-waiting')).toBeVisible();
  await expect(agenda).toHaveCount(0);
  await expect(today).toBeInViewport();
  await expect(agenda).toContainText('From the server');
  await expect(agenda).not.toContainText('From my library');

  // and back, onto what is kept
  await page.getByTestId('calendar-mine').click();
  await expect(today).toBeInViewport();
  await expect(agenda).not.toContainText('From the server');
});

test('calendar: a choice that does not load says so, and the other one can still be picked (1.51.1)', async ({ page, app }) => {
  await page.route('**/api/releases?*', (route) =>
    new URL(route.request().url()).searchParams.get('scope') === 'mine' ? route.continue() : route.fulfill({ status: 500, json: { detail: 'No luck today' } }),
  );
  await app.signIn();
  await app.nav.go('calendar');
  await page.getByTestId('calendar-mine').click();
  await expect(page.getByTestId('agenda-day-today')).toBeVisible();
  await page.getByTestId('calendar-server').click();
  await expect(page.getByText('The calendar did not load')).toBeVisible();
  await page.getByTestId('calendar-mine').click();
  await expect(page.getByTestId('agenda-day-today')).toBeVisible();
  await expect(page.getByText('The calendar did not load')).toHaveCount(0);
});
