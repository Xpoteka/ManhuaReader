/** Reader geometry: page heights, which page is on screen, tap zones. Pure functions, unit tested. */
import type { Page } from './api';

/** Pages whose size is unknown are drawn this tall (height / width) until they load. */
export const FALLBACK_RATIO = 1.45;

export function pageHeight(page: Pick<Page, 'width' | 'height'>, width: number): number {
  const ratio = page.width && page.height ? page.height / page.width : FALLBACK_RATIO;
  return Math.max(1, Math.round(width * ratio));
}

/** Top of each page in a vertical strip, plus the total height as the last entry. */
export function offsets(heights: number[], gap: number): number[] {
  const out: number[] = [];
  let y = 0;
  for (const h of heights) {
    out.push(y);
    y += h + gap;
  }
  out.push(Math.max(0, y - gap));
  return out;
}

/**
 * The page being read: the one under a line a third of the way down the screen, so a page counts
 * once it fills most of the view. At the very bottom of the strip it is the last page.
 */
export function pageAt(tops: number[], scrollY: number, viewport: number): number {
  const count = tops.length - 1;
  if (count <= 0) return 0;
  const total = tops[count];
  if (scrollY + viewport >= total - 2) return count - 1;
  const line = scrollY + viewport / 3;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= line) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export type Zone = 'prev' | 'menu' | 'next';

/** Left 30% goes back, right 30% forward, the middle shows the menu. Reversed for right-to-left. */
export function tapZone(x: number, width: number, rtl = false): Zone {
  const f = width > 0 ? x / width : 0.5;
  if (f < 0.3) return rtl ? 'next' : 'prev';
  if (f > 0.7) return rtl ? 'prev' : 'next';
  return 'menu';
}

/** Size of a page drawn inside a box without cropping. */
export function fitContain(pw: number | null, ph: number | null, bw: number, bh: number): { width: number; height: number } {
  if (!pw || !ph) return { width: bw, height: bh };
  const s = Math.min(bw / pw, bh / ph);
  return { width: Math.round(pw * s), height: Math.round(ph * s) };
}

/** Clamp a saved page to the chapter (a chapter downloaded again can have fewer pages). */
export function startPage(saved: number | undefined | null, count: number, completed?: boolean): number {
  if (count <= 0) return 0;
  if (completed) return 0; // a finished chapter opens at the start
  return Math.min(Math.max(saved ?? 0, 0), count - 1);
}

/** From this window width the app shows a sidebar instead of a bottom bar. */
export const WIDE_SCREEN = 900;

/** Library grid: columns for a screen width. */
export function gridColumns(width: number): number {
  if (width >= 1400) return 8;
  if (width >= 1100) return 6;
  if (width >= 800) return 5;
  if (width >= 560) return 4;
  return 3;
}
