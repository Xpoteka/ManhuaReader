/** Reader geometry: page heights, which page is on screen, tap zones. Pure functions, unit tested. */
import type { Page } from './types';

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

/** Library grid: columns for a screen width. */
export function gridColumns(width: number): number {
  if (width >= 1400) return 8;
  if (width >= 1100) return 6;
  if (width >= 800) return 5;
  if (width >= 560) return 4;
  return 3;
}

// ---------------------------------------------------------------- the reading strip

/**
 * What the reader shows, in order: the pages of each chapter it has open, each chapter followed by its
 * end (the EndCard). The next chapter is added after the end when the reader gets close, so reading goes
 * on without leaving the screen. Items are only ever added at the end, so an index stays valid.
 */
export type StripItem = { kind: 'page'; key: string; seg: number; page: number; data: Page } | { kind: 'end'; key: string; seg: number };

export function stripItems(chapters: { id: number; pages: Page[] }[]): StripItem[] {
  const out: StripItem[] = [];
  chapters.forEach((c, seg) => {
    c.pages.forEach((p, page) => out.push({ kind: 'page', key: `${c.id}:${page}`, seg, page, data: p }));
    out.push({ kind: 'end', key: `${c.id}:end`, seg });
  });
  return out;
}

/** The item of a chapter's page (the open chapters are `seg` 0, 1, ...). */
export function itemOf(items: StripItem[], seg: number, page: number): number {
  const i = items.findIndex((it) => it.seg === seg && it.kind === 'page' && it.page === page);
  return i < 0
    ? Math.max(
        0,
        items.findIndex((it) => it.seg === seg),
      )
    : i;
}

/** The item of a chapter's end. */
export function endOf(items: StripItem[], seg: number): number {
  return items.findIndex((it) => it.seg === seg && it.kind === 'end');
}

/** End item index for every segment in a single O(N) pass, avoiding O(segs * items) scans on scroll. */
export function segEndsOf(items: StripItem[], count: number): number[] {
  const out = new Array<number>(count).fill(-1);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'end' && it.seg < count) out[it.seg] = i;
  }
  return out;
}

/**
 * A place in the strip: the item at the top of the screen and how far into it (0 to 1). Saved as the
 * chapter's page and offset, so the same line of the same page is at the top when the chapter opens again.
 */
export type Place = {
  index: number;
  offset: number;
  /** The item being read: the one under a line a third of the way down (the page number shown). */
  reading: number;
  /** The last item whose end has been on screen: a chapter is finished when the end of its last page was. */
  seen: number;
};

/** The item at `y` in a strip with these tops (`offsets()`, total height last). */
export function itemAt(tops: number[], y: number): number {
  const count = tops.length - 1;
  if (count <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Where the reader is in a vertical strip scrolled to `scrollY`, with a screen `viewport` tall. */
export function placeIn(tops: number[], heights: number[], scrollY: number, viewport: number): Place {
  const y = Math.max(0, scrollY);
  const index = itemAt(tops, y);
  const h = heights[index] || 1;
  const offset = Math.min(1, Math.max(0, (y - tops[index]) / h));
  const reading = itemAt(tops, y + viewport / 3);
  // the last item that ends on screen (2 points of slack for rounding)
  const bottom = y + viewport + 2;
  let seen = itemAt(tops, bottom);
  if (tops[seen] + (heights[seen] ?? 0) > bottom) seen -= 1;
  return { index, offset, reading, seen };
}

/** The scroll position that puts `offset` of item `index` at the top of the screen. */
export function scrollFor(tops: number[], heights: number[], index: number, offset: number): number {
  const i = Math.min(Math.max(index, 0), Math.max(0, heights.length - 1));
  return Math.max(0, Math.round((tops[i] ?? 0) + (heights[i] ?? 0) * Math.min(Math.max(offset, 0), 1)));
}

/**
 * Paged mode: a page much longer than the screen (a webtoon strip) is shown as wide as the screen allows
 * and scrolls down inside its page, instead of shrinking to an unreadable sliver.
 */
export function isTall(page: Pick<Page, 'width' | 'height'>, boxWidth: number, boxHeight: number): boolean {
  if (!page.width || !page.height || boxWidth <= 0 || boxHeight <= 0) return false;
  const ratio = page.height / page.width;
  return ratio >= 2.5 && boxHeight / ratio < boxWidth * 0.7;
}

/** Where a chapter opens: its saved page and how far into it, or the start when it was finished. */
export function startPlace(
  progress: { page?: number | null; offset?: number | null; completed?: boolean } | null | undefined,
  count: number,
): { page: number; offset: number } {
  const page = startPage(progress?.page, count, progress?.completed);
  const offset = progress?.completed || page !== (progress?.page ?? 0) ? 0 : (progress?.offset ?? 0);
  return { page, offset: Math.min(Math.max(offset, 0), 1) };
}

/**
 * Whether a chapter's pages may hold their pictures: only the chapter being read and the ones just
 * before and after it (1.27.0). The strip keeps growing while reading on, so chapters read long ago keep
 * their place (the strip doesn't move) but are drawn without pictures.
 */
export function holdsPictures(seg: number, readingSeg: number): boolean {
  return Math.abs(seg - readingSeg) <= 1;
}

/** Pages kept drawn around the screen, in screens (FlatList windowSize): fewer on phones and tablets, where memory is short. */
export function readerWindow(platform: string): number {
  return platform === 'web' ? 7 : 3;
}

/**
 * How many chapters to take off the top of the strip (1.28.0). Reading on for an hour adds chapter after
 * chapter below; on iPads the screen process keeps something for every page it ever drew in that one long
 * list, and an hour of it reached its 3 GB limit. Once the reader is in the third chapter of the strip, it
 * starts again from the chapter before the one being read (a new list, at the same place).
 */
export const REFRESH_AFTER = 2;
export function chaptersToDrop(readingSeg: number): number {
  return readingSeg >= REFRESH_AFTER ? readingSeg - 1 : 0;
}

/** The same place in the strip once its first `drop` chapters are gone. */
export function placeAfterDrop(items: StripItem[], drop: number, place: { index: number; offset: number }): { index: number; offset: number } {
  const gone = items.findIndex((it) => it.seg >= drop);
  return { index: Math.max(0, place.index - (gone < 0 ? 0 : gone)), offset: place.offset };
}
