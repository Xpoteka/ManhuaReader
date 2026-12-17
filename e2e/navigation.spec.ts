/** The website's navigation (1.33.0): the sidebar when wide, a burger menu with a drawer when narrower. */
import { expect, test } from './support/fixtures';

test('the website has the sidebar when wide and a burger menu when narrower', async ({ page, app }, info) => {
  await app.signIn();
  const sidebar = page.getByTestId('nav-sidebar');
  const topBar = page.getByTestId('nav-top-bar');
  const drawer = page.getByTestId('nav-drawer');

  if (info.project.name === 'desktop') {
    // wide: the sidebar, never the floating tab bar
    await expect(sidebar).toBeVisible();
    await expect(topBar).toHaveCount(0);
    await expect(page.getByTestId('tab-bar-away')).toHaveCount(0);
    // the window gets narrower: the sidebar turns into a burger menu
    await page.setViewportSize({ width: 700, height: 800 });
  }
  await expect(sidebar).toHaveCount(0);
  await expect(topBar).toBeVisible();
  await expect(topBar).toContainText('Home');
  await expect(drawer).toHaveCount(0);

  // the burger slides the sidebar out; a place goes there and closes it
  await app.nav.menu.click();
  await expect(drawer).toBeVisible();
  await expect(app.nav.tab('index')).toHaveAttribute('aria-selected', 'true');
  await app.nav.tab('calendar').click();
  await expect(drawer).toHaveCount(0);
  await expect(topBar).toContainText('Calendar');
  await expect(page).toHaveURL(/\/calendar/);

  // the cross and Escape close it too, and the page stays where it was
  await app.nav.menu.click();
  await page.getByTestId('nav-menu-close').click();
  await expect(drawer).toHaveCount(0);
  await app.nav.menu.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/\/calendar/);

  // the mark in the top bar goes Home (1.33.1)
  await page.getByTestId('nav-mark').click();
  await expect(topBar).toContainText('Home');
  await expect(app.nav.tab('index')).toHaveCount(0); // the drawer stayed shut
  await expect(page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);

  // search sits in the top bar
  await page.getByTestId('nav-search').click();
  await expect(page).toHaveURL(/\/library/);
  await expect(page.getByTestId('library-search')).toBeFocused();

  if (info.project.name === 'desktop') {
    // wide again: the sidebar is back
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(sidebar).toBeVisible();
    await expect(topBar).toHaveCount(0);
    // the sidebar's mark goes Home too (1.33.1)
    await app.nav.go('calendar');
    await expect(page).toHaveURL(/\/calendar/);
    await page.getByTestId('nav-mark').click();
    await expect(app.nav.tab('index')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);
  }
});
