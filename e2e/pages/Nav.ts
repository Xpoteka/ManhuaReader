import type { Locator, Page } from '@playwright/test';

/** The sidebar (wide screens) or the tab bar (phones), and Settings' pages. */
export class Nav {
  constructor(private readonly page: Page) {}

  /** A place in the sidebar or bottom bar: index (Home), library, calendar, settings. */
  tab(name: string): Locator {
    return this.page.getByTestId(`nav-${name}`);
  }

  /** A settings page: Settings, then the subject (account, reading, lists, admin ...), and below Admin its page (library, scraper, list-sites, users). */
  async settings(key: string, adminPage?: string) {
    await this.tab('settings').click();
    await this.tab('settings').click(); // Settings keeps its last page; a second press goes back to its menu
    await this.page.getByTestId(`settings-${key}`).click();
    if (adminPage) await this.page.getByTestId(`settings-${adminPage}`).click();
  }
}
