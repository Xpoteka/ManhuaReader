/** An ebook stays at the same words: with the bars opened and closed, other text sizes, and a turned screen (1.47.0). */
import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import { api } from './support/api';

/** The first words on the page. */
const firstLine = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('[data-testid=epub-host]')!.getBoundingClientRect();
    for (const f of Array.from(document.querySelectorAll<HTMLIFrameElement>('.epub-container iframe'))) {
      const r = f.getBoundingClientRect();
      if (r.bottom <= host.top + 4 || r.top > host.top + 60 || r.right <= host.left + 4 || r.left > host.right) continue;
      for (let y = host.top + 2 - r.top; y < host.top + 300 - r.top; y += 4) {
        const c = f.contentDocument!.caretRangeFromPoint(host.left + 60 - r.left, y);
        if (!c || c.startContainer.nodeType !== 3) continue;
        const one = c.cloneRange();
        one.setEnd(c.startContainer, Math.min(c.startOffset + 1, c.startContainer.textContent!.length));
        const line = one.getBoundingClientRect();
        if (line.height && line.top + line.height / 2 < host.top - r.top) continue;
        return `${c.startContainer.textContent!.slice(0, 30)}@${c.startOffset}`;
      }
    }
    return null;
  });

for (const flow of ['pages', 'scroll'] as const) {
  test(`an ebook read as ${flow} keeps its place through the menu, the text size and a turned screen`, async ({ page, app }) => {
    test.setTimeout(120_000);
    const books: { id: number; kind: string; title: string }[] = await api('/api/books');
    const epub = books.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles')!;
    await api(`/api/books/${epub.id}/progress`, { method: 'DELETE' });
    await app.signIn();
    await page.goto(`/book/read/${epub.id}`);
    const size = page.viewportSize()!;
    const bars = page.getByTestId('reader-back');
    const middle = () => page.mouse.click(size.width * 0.5, size.height * 0.5);
    const show = () =>
      expect(async () => {
        if (!(await bars.isVisible())) await middle();
        await expect(bars).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 15_000 });
    await expect(page.locator('iframe').first()).toBeVisible({ timeout: 15_000 });
    await show();
    await page.getByTestId('reader-look').click();
    await page.getByTestId(`flow-${flow}`).click();
    await page.mouse.click(8, 8);
    await expect(page.getByTestId('look-sheet')).toBeHidden();
    await expect(page.locator('iframe').first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    // some way into the book
    if (flow === 'pages') {
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(300);
      }
    } else {
      await page.mouse.move(size.width * 0.5, size.height * 0.5);
      await page.mouse.wheel(0, 900);
    }
    await page.waitForTimeout(1500);
    const line = await firstLine(page);
    expect(line).toBeTruthy();

    for (let i = 0; i < 20; i++) {
      const was = await bars.isVisible();
      await middle();
      await expect(bars).toBeVisible({ visible: !was });
    }
    expect(await firstLine(page)).toBe(line);

    // bigger and back again
    await show();
    await page.getByTestId('reader-look').click();
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('font-bigger').click();
      await page.waitForTimeout(700);
    }
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('font-smaller').click();
      await page.waitForTimeout(700);
    }
    await page.mouse.click(8, 8);
    await expect.poll(() => firstLine(page), { timeout: 5000 }).toBe(line);

    // turned and back, three times
    for (let i = 0; i < 3; i++) {
      await page.setViewportSize({ width: size.height, height: size.width });
      await page.waitForTimeout(900);
      await page.setViewportSize(size);
      await page.waitForTimeout(900);
    }
    await expect.poll(() => firstLine(page), { timeout: 5000 }).toBe(line);
  });
}

test('an ebook goes where its progress bar is dragged to', async ({ page, app }) => {
  test.setTimeout(60_000);
  const books: { id: number; kind: string; title: string }[] = await api('/api/books');
  const epub = books.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles')!;
  await api(`/api/books/${epub.id}/progress`, { method: 'DELETE' });
  await app.signIn();
  await page.goto(`/book/read/${epub.id}`);
  const size = page.viewportSize()!;
  await expect(page.locator('iframe').first()).toBeVisible({ timeout: 15_000 });
  const bar = page.getByRole('slider', { name: 'Place in the book' });
  await expect(async () => {
    if (!(await bar.isVisible())) await page.mouse.click(size.width * 0.5, size.height * 0.5);
    await expect(bar).toBeVisible({ timeout: 1000 });
    await page.waitForTimeout(2600); // the bars hide by themselves a moment after opening
    await expect(bar).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 20_000 });
  const box = (await bar.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
  await expect(page.getByTestId('reader-progress-label')).toHaveText('60% of the book');
  await page.mouse.up();
  const shown = async () => Number(/\d+/.exec((await page.getByTestId('reader-percent').textContent()) ?? '')?.[0]);
  await expect.poll(shown).toBeGreaterThan(40);
  expect(await shown()).toBeLessThan(80);
  await expect.poll(async () => (await api(`/api/books/${epub.id}`)).progress?.fraction ?? 0).toBeGreaterThan(0.4); // and saved
});
