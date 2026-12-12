/** The calendar agenda, and signing out. */
import { expect, test } from './support/fixtures';

test('calendar: one agenda, what arrived above Today and what is coming below it, and signing out', async ({ page, app }) => {
  await app.signIn();
  await app.nav.tab('calendar').click();
  const agenda = page.getByTestId('calendar');
  // no switches: everything on one list
  await expect(page.getByTestId('calendar-coming')).toHaveCount(0);
  await expect(page.getByTestId('calendar-mine')).toHaveCount(0);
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
