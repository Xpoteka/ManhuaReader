/** Reader geometry: page & slice heights, virtual gutters, exact (page, offset) mapping, tap zones. Pure functions, unit tested. */
import type { Page, PageSlice } from './types';

/** Pages whose size is unknown are drawn this tall (height / width) until they load. */
export const FALLBACK_RATIO = 1.45;

export function pageHeight(page: Pick<Page, 'width' | 'height'>, width: number): number {
  const ratio = page.width && page.height ? page.height / page.width : FALLBACK_RATIO;
  return Math.max(1, Math.round(width * ratio));
}

/**
 * Top of each item in a vertical strip, plus the total height as the last entry.
 * `itemGaps`: optional per-item bottom gap (e.g. 0 between slices of the same source page).
 */
export function offsets(heights: number[], gap: number, itemGaps?: readonly number[]): number[] {
  const out: number[] = [];
  let y = 0;
  for (let i = 0; i < heights.length; i++) {
    out.push(y);
    const g = itemGaps ? itemGaps[i] : gap;
    y += heights[i] + (i < heights.length - 1 ? g : 0);
  }
  out.push(Math.max(0, y));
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

export type SliceMeta = {
  index: number;
  y: number;
  h: number;
  pageHeight: number;
  url: string;
  thumbhash?: string;
  last: boolean;
};

/**
 * What the reader shows, in order: the pages (or gutter-aligned slices + virtual gutters of tall pages)
 * of each open chapter, each chapter followed by its end card.
 */
export type StripItem =
  | { kind: 'page'; key: string; seg: number; page: number; data: Page; slice?: SliceMeta }
  | { kind: 'gutter'; key: string; seg: number; page: number; y: number; h: number; pageWidth: number | null; pageHeight: number; color: string; last: boolean }
  | { kind: 'end'; key: string; seg: number };

/** Bottom gap after `item`: 0 between slices of the same source page so splits never show a seam. */
export function itemGap(item: StripItem, gap: number): number {
  if (item.kind === 'page' && item.slice && !item.slice.last) return 0;
  if (item.kind === 'gutter' && !item.last) return 0;
  return gap;
}

/** Height (points) of any strip item at `pageWidth`. */
export function stripItemHeight(item: StripItem, pageWidth: number, loadedSize?: { w: number; h: number }): number {
  if (item.kind === 'gutter') {
    const ratio = item.pageWidth && item.pageWidth > 0 ? item.h / item.pageWidth : item.h / 800;
    return Math.max(1, Math.round(pageWidth * ratio));
  }
  if (item.kind === 'page' && item.slice) {
    const w = item.data.width ?? loadedSize?.w ?? null;
    if (w && w > 0) return Math.max(1, Math.round((pageWidth * item.slice.h) / w));
  }
  if (item.kind === 'page') {
    return pageHeight(loadedSize ? { width: loadedSize.w, height: loadedSize.h } : item.data, pageWidth);
  }
  return 0;
}

export function stripItems(chapters: { id: number; pages: Page[] }[], opts: { expandSlices?: boolean } = {}): StripItem[] {
  const expand = opts.expandSlices ?? true;
  const out: StripItem[] = [];
  chapters.forEach((c, seg) => {
    c.pages.forEach((p, page) => {
      if (expand && p.slices && p.slices.length > 1 && p.height && p.height > 0) {
        p.slices.forEach((sl, k) => {
          const last = k === p.slices!.length - 1;
          if (sl.kind === 'gutter') {
            out.push({
              kind: 'gutter',
              key: `${c.id}:${page}:g${k}`,
              seg,
              page,
              y: sl.y,
              h: sl.h,
              pageWidth: p.width,
              pageHeight: p.height!,
              color: sl.color,
              last,
            });
          } else {
            out.push({
              kind: 'page',
              key: `${c.id}:${page}:s${sl.slice}`,
              seg,
              page,
              data: p,
              slice: { index: sl.slice, y: sl.y, h: sl.h, pageHeight: p.height!, url: sl.url, thumbhash: sl.thumbhash, last },
            });
          }
        });
      } else {
        out.push({ kind: 'page', key: `${c.id}:${page}`, seg, page, data: p });
      }
    });
    out.push({ kind: 'end', key: `${c.id}:end`, seg });
  });
  return out;
}

/** Maps a scroll position `(item, localOffset)` back to source `(page, offset)` for server progress sync. */
export function toPageProgress(item: StripItem, localOffset: number, chapterPages: number): { page: number; offset: number } {
  const clamped = Math.min(1, Math.max(0, localOffset));
  if (item.kind === 'end') return { page: Math.max(0, chapterPages - 1), offset: 1 };
  if (item.kind === 'gutter') {
    const off = item.pageHeight > 0 ? (item.y + clamped * item.h) / item.pageHeight : clamped;
    return { page: item.page, offset: Math.min(1, Math.max(0, off)) };
  }
  if (item.slice && item.slice.pageHeight > 0) {
    const off = (item.slice.y + clamped * item.slice.h) / item.slice.pageHeight;
    return { page: item.page, offset: Math.min(1, Math.max(0, off)) };
  }
  return { page: item.page, offset: clamped };
}

/** Maps a saved source `(page, pageOffset)` into the exact strip item index and local offset inside that slice/gutter. */
export function fromPageProgress(items: StripItem[], seg: number, page: number, pageOffset: number): { index: number; offset: number } {
  const clamped = Math.min(1, Math.max(0, pageOffset));
  let firstMatch = -1;
  let lastMatch = -1;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.seg !== seg || it.kind === 'end' || it.page !== page) continue;
    if (firstMatch < 0) firstMatch = i;
    lastMatch = i;
    if (it.kind === 'page' && !it.slice) return { index: i, offset: clamped };
    const y = it.kind === 'gutter' ? it.y : it.slice!.y;
    const h = it.kind === 'gutter' ? it.h : it.slice!.h;
    const total = it.kind === 'gutter' ? it.pageHeight : it.slice!.pageHeight;
    const targetY = clamped * total;
    if (targetY >= y && targetY < y + h && h > 0) {
      return { index: i, offset: Math.min(1, Math.max(0, (targetY - y) / h)) };
    }
  }
  if (lastMatch >= 0 && clamped >= 1) return { index: lastMatch, offset: 1 };
  if (firstMatch >= 0) return { index: firstMatch, offset: clamped };
  return { index: itemOf(items, seg, page), offset: clamped };
}

/** The first strip item of a chapter's logical page (the open chapters are `seg` 0, 1, ...). */
export function itemOf(items: StripItem[], seg: number, page: number): number {
  const i = items.findIndex((it) => it.seg === seg && it.kind !== 'end' && it.page === page);
  return i < 0
    ? Math.max(
        0,
        items.findIndex((it) => it.seg === seg),
      )
    : i;
}

/**
 * Current strip item index from the logical reading place `(seg, page)` and the reader's exact
 * strip index (which distinguishes slices within a page and the end card). Only uses `reading.index`
 * when it belongs to `items` and matches `(at.seg, at.page)`, so backward scrolls or scrubs to an
 * earlier page never stay pinned to a prior high-water mark.
 */
export function resolveReadingItem(
  items: StripItem[],
  at: { seg: number; page: number },
  reading: { items: StripItem[]; index: number } | null,
): number {
  if (reading && reading.items === items) {
    const it = items[reading.index];
    if (it && it.seg === at.seg) {
      if (it.kind !== 'end' && it.page === at.page) return reading.index;
      if (it.kind === 'end') {
        const prev = reading.index > 0 ? items[reading.index - 1] : undefined;
        const lastPage = prev && prev.seg === at.seg && prev.kind !== 'end' ? prev.page : -1;
        if (at.page === lastPage) return reading.index;
      }
    }
  }
  return itemOf(items, at.seg, at.page);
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

/**
 * The vertical slices `PagedReader` renders inside a tall un-expanded page's ScrollView, or `null`
 * when the page is rendered as a single image (already expanded in vertical mode, short, or unsliced).
 */
export function pagedSlices(item: StripItem & { kind: 'page' }, pageWidth: number, viewportHeight?: number): PageSlice[] | null {
  if (item.slice || !item.data.slices || item.data.slices.length <= 1 || !item.data.width) return null;
  const tall =
    viewportHeight !== undefined
      ? isTall(item.data, pageWidth, viewportHeight)
      : !!(item.data.height && item.data.height / item.data.width >= 2.5);
  return tall ? item.data.slices : null;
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
