import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The navigation and Settings' pages. The website has the sidebar on a desktop, and on a phone (narrower
 * than 900) a top bar whose burger button slides the same sidebar out as a drawer (1.33.0).
 */
export class Nav {
  constructor(private readonly page: Page) {}

  /** A place in the sidebar or the drawer: index (Home), library, calendar, settings. In a narrow window, open() first. */
  tab(name: string): Locator {
    return this.page.getByTestId(`nav-${name}`);
  }

  /** The burger button of the top bar (narrow windows only). */
  get menu(): Locator {
    return this.page.getByTestId('nav-menu');
  }

  get drawer(): Locator {
    return this.page.getByTestId('nav-drawer');
  }

  /** Makes the places reachable: opens the drawer in a narrow window (and waits until it has slid in), does nothing beside the sidebar. */
  async open() {
    await expect(this.menu.or(this.page.getByTestId('nav-sidebar')).first()).toBeVisible();
    if (!(await this.menu.isVisible())) return;
    await expect(this.drawer).toHaveCount(0); // not one still sliding away
    await this.menu.click();
    await expect.poll(async () => (await this.drawer.boundingBox())?.x).toBe(0);
  }

  /** Goes to a place (index, library, calendar, settings), through the drawer in a narrow window (gone again after). */
  async go(name: string) {
    // the navigation first (a page may still be leaving over it), then which kind it is
    await expect(this.menu.or(this.page.getByTestId('nav-sidebar')).or(this.drawer).first()).toBeVisible();
    const narrow = await this.menu.isVisible();
    if (narrow && !(await this.drawer.isVisible())) await this.open();
    await this.tab(name).click();
    if (narrow) await expect(this.drawer).toHaveCount(0);
  }

  /** A settings page: Settings, then the subject (account, reading, lists, admin ...), and below Admin its page (library, scraper, list-sites, users). */
  async settings(key: string, adminPage?: string) {
    await this.go('settings');
    await this.go('settings'); // Settings keeps its last page; a second press goes back to its menu
    await this.page.getByTestId(`settings-${key}`).click();
    if (adminPage) await this.page.getByTestId(`settings-${adminPage}`).click();
  }
}
