/** The easter eggs (1.31.0): the cultivation realm behind the app's version, the night owl, and Home pulled too far. */
import { expect, test } from './support/fixtures';
import { api } from './support/api';

test('seven quick taps on the app version open the cultivation realm, made of the chapters read', async ({ page, app }) => {
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id, read: true } }); // its 3 chapters
  await app.signIn();
  await app.nav.settings('about');
  const version = page.getByTestId('app-version');
  await expect(version).toHaveText(/^ManhuaReader \d+\.\d+\.\d+$/);
  for (let i = 0; i < 6; i++) await version.click();
  await expect(page.getByTestId('realm')).toHaveCount(0); // six is not enough
  await version.click();
  await expect(page.getByTestId('settings-realm-page')).toBeVisible();
  await expect(page.getByTestId('realm-name')).toHaveText('Mortal');
  await expect(page.getByTestId('realm-chapters')).toHaveText('3');
  await expect(page.getByTestId('realm-next')).toHaveText('97 chapters to Qi Condensation');
  await expect(page.getByTestId('breakthrough')).toHaveCount(0); // a Mortal has nothing to celebrate
});

test('the night owl: a chapter finished at half past three in the morning gets a word on its end card', async ({ page, app }) => {
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  const status = (await api(`/api/series/${tower.id}`)).my_status;
  const night = new Date();
  night.setHours(3, 30, 0, 0);
  await page.clock.setSystemTime(night);
  await app.signIn();
  await (await app.library.onServer('Tower of Tests')).click();
  await page.getByTestId('read-next').click();
  await expect(page.getByTestId('vertical-reader')).toBeVisible();
  await expect(async () => {
    await page.getByTestId('vertical-reader').evaluate((el) => (el.scrollTop += 700));
    await expect(page.getByTestId('end-card').first()).toBeAttached({ timeout: 300 });
  }).toPass();
  await page.getByTestId('end-card').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('night-owl').first()).toHaveText('The sect elders are asleep. You should be too.');
  // reading moved My status on to Reading: leave it as it was (resetState doesn't put statuses back)
  if (status) await api(`/api/shelf/${tower.id}/status`, { method: 'PUT', body: { status } });
});

test('Home pulled too far: the ink spirit comes down on its thread, and only on Home', async ({ page, app }, info) => {
  test.skip(info.project.name !== 'phone', 'touch only');
  await app.signIn();
  const visible = (id: string) => page.locator(`[data-testid="${id}"]:visible`);
  const pull = async (from: number, to: number) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: from }] });
    for (let i = 1; i <= 16; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: from + ((to - from) * i) / 16 }] });
      await page.waitForTimeout(16);
    }
    return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  await expect(page.getByTestId('home')).toBeVisible();
  // far enough to load again, not too far: no spirit
  let lift = await pull(200, 450); // 250 px: past far enough (128), short of too far (320)
  await expect(visible('pull-ready')).toHaveCount(1);
  await expect(visible('peek')).toHaveCount(0);
  await lift();
  await expect(visible('refreshing')).toHaveCount(0);
  // too far: it comes, and goes back up when the finger lets go
  lift = await pull(200, 700);
  await expect(visible('peek')).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Hello down there' })).toBeVisible();
  await lift();
  await expect(visible('peek')).toHaveCount(0);

  // the Library has pull to refresh too, but no spirit
  await app.nav.tab('library').click();
  await expect(page.getByTestId('library')).toBeVisible();
  lift = await pull(260, 760);
  await expect(visible('pull-ready')).toHaveCount(1);
  await expect(visible('peek')).toHaveCount(0);
  await lift();
});
