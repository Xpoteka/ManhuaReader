import type { Page } from '@playwright/test';

/** A finger on the screen, as real touch events (phone project only). */
export class Touch {
  constructor(private readonly page: Page) {}

  /** From y0 to y1 at x. */
  async swipe(x: number, y0: number, y1: number, steps = 12) {
    const cdp = await this.page.context().newCDPSession(this.page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / steps }] });
      await this.page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  /** A finger kept still on (x, y) for `ms`, then lifted: a long press. */
  async hold(x: number, y: number, ms = 900) {
    const cdp = await this.page.context().newCDPSession(this.page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await this.page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  /** Sideways from x0 to x1 at y; `hold` keeps it down at the end and returns how to lift it. */
  async swipeX(y: number, x0: number, x1: number, { steps = 12, hold = false } = {}) {
    const cdp = await this.page.context().newCDPSession(this.page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y }] });
      await this.page.waitForTimeout(16);
    }
    const up = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    if (!hold) await up();
    return up;
  }
}
