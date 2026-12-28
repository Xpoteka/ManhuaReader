import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

import type { Nav } from './Nav';

export type Scope = 'mine' | 'server';

/** The Library tab: its grid, the Filter sheet's scope, the filters that are on. */
export class LibraryPage {
  constructor(
    private readonly page: Page,
    private readonly nav: Nav,
  ) {}

  /** The Library, showing my shelf ("mine") or everything on the server ("server"). */
  async open(scope: Scope) {
    await this.nav.go('library');
    await this.pickScope(scope);
  }

  /** In the Filter sheet (1.8.0): My library ("mine") or everything on the server ("server"). */
  async pickScope(scope: Scope) {
    await this.page.getByTestId('filters').click();
    await this.page.getByTestId(`scope-${scope}`).click();
    await this.page.getByTestId('filters-done').click();
  }

  /**
   * Turns the filters off again. Wide screens show each filter that is on as a chip beside the toolbar: `chip`
   * turns its own off. Phones show no chips (1.15.0, no room): there the Filter button counts what is on, the
   * sheet says which (`row`: a filter's row on the sheet's first page and what it shows), and Clear all turns
   * all of them off.
   */
  async filterOff(info: TestInfo, chip: string, row?: { page: string; value: string }) {
    if (info.project.name === 'desktop') return this.page.getByTestId(`active-${chip}`).click();
    await expect(this.page.getByTestId('active-filters')).toHaveCount(0);
    await expect(this.page.getByTestId('filters')).toContainText(/Filter, \d/);
    await this.page.getByTestId('filters').click();
    if (row) await expect(this.page.getByTestId(`filter-row-${row.page}`)).toContainText(row.value);
    await this.page.getByTestId('filters-clear').click();
    await this.page.getByTestId('filters-done').click();
  }

  /** The line under the Library's title: "My library, …" or "Everything on …". */
  get line(): Locator {
    return this.page.getByTestId('library').getByTestId('page-title-line');
  }

  /** A tile in the grid. On a server with books its label also says the format ("Paged Saga, Comic"). */
  tile(title: string): Locator {
    const name = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.page.getByTestId('library').getByLabel(new RegExp(`^${name}(, (Comic|Ebook|Audiobook|Hörbuch|E-Book))?$`));
  }

  /** A series on the server, from "Everything" (a new user's own shelf starts empty). */
  async onServer(title: string): Promise<Locator> {
    await this.open('server');
    return this.tile(title);
  }
}
