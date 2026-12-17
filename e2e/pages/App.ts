import { expect, type Page } from '@playwright/test';

import { LibraryPage } from './LibraryPage';
import { Nav } from './Nav';
import { Touch } from './Touch';

/**
 * The app as a test drives it: `app.signIn()`, `app.nav.settings('account')`, `app.library.open('mine')`,
 * `app.touch.swipe(...)`, `app.reader.stripY()`. Tests get one as the `app` fixture (support/fixtures.ts).
 */
export class App {
  readonly nav: Nav;
  readonly library: LibraryPage;
  readonly touch: Touch;
  readonly reader: { stripY: () => Promise<number> };

  constructor(readonly page: Page) {
    this.nav = new Nav(page);
    this.library = new LibraryPage(page, this.nav);
    this.touch = new Touch(page);
    this.reader = {
      /** How far the vertical reader's strip has scrolled. */
      stripY: () => page.getByTestId('vertical-reader').evaluate((el) => Math.round(el.scrollTop)),
    };
  }

  /** Signs in on the sign-in screen and waits for Home's greeting. */
  async signIn(username = 'reader', password = 'reader-pass') {
    await this.page.goto('/');
    await expect(this.page.getByTestId('server')).toHaveCount(0); // the web app talks to the server it came from
    await this.page.getByTestId('username').fill(username);
    await this.page.getByTestId('password').fill(password);
    await this.page.getByTestId('sign-in').click();
    await expect(this.page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);
  }

  /** signIn() without checking the greeting, which is in the account's language. */
  async signInAnyLanguage(username: string, password: string) {
    await this.page.goto('/');
    await this.page.getByTestId('username').fill(username);
    await this.page.getByTestId('password').fill(password);
    await this.page.getByTestId('sign-in').click();
    await expect(this.page.getByTestId('nav-settings').or(this.page.getByTestId('nav-menu'))).toBeVisible();
  }
}
