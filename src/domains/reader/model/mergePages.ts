/**
 * Merges newly available server page metadata (tall-strip `slices`, `thumbhash`, and previously
 * unknown dimensions) from a fresh `/api/chapters/:id` response into an already-open chapter without
 * shifting layout at or above the page currently being read. Pure, unit tested.
 */
import type { ChapterDetail, Page } from './types';

/** Pages taller than this (px) are eligible for server-side vertical slicing (matches `server/slice.ts`). */
export const SLICE_MIN_HEIGHT = 2_200;

/** Delay (ms) before a single cold-open refresh adopts slices computed in the background for remaining pages. */
export const COLD_SLICE_REFRESH_MS = 3_500;

/** Shorter delay (ms) when the opening page itself is tall and lacks slices on a cold open. */
export const COLD_CURRENT_SLICE_REFRESH_MS = 2_000;

const hasSlices = (p: Page): boolean => !!p.slices && p.slices.length > 1;
const isUnslicedTallPage = (p: Page | undefined): boolean => !!p && (p.height ?? 0) > SLICE_MIN_HEIGHT && !hasSlices(p);

const PAGE_ITEM_KEY = /^(\d+):(\d+)(?::s\d+)?$/;

/** Whether `chapter` still has tall pages (`height > SLICE_MIN_HEIGHT`) without multi-slice metadata. */
export function hasUnslicedTallPages(chapter: ChapterDetail): boolean {
  return chapter.pages.some(isUnslicedTallPage);
}

/** Cold-open refresh delay (ms): shorter when `openPage` itself is tall and lacks slices. */
export function coldSliceRefreshMs(chapter: ChapterDetail, openPage: number): number {
  const at = chapter.pages[openPage];
  const page = at?.index === openPage ? at : chapter.pages.find((p) => p.index === openPage);
  return isUnslicedTallPage(page) ? COLD_CURRENT_SLICE_REFRESH_MS : COLD_SLICE_REFRESH_MS;
}

/**
 * Parses a reader `<PageImage>` item key (`<chapterId>:<page>` or `<chapterId>:<page>:s<slice>`)
 * into its chapter id and 0-based page index, or `null` for non-page keys (e.g. `:end`, `:g<n>`).
 */
export function parsePageItemKey(itemKey: string): { chapterId: number; page: number } | null {
  const m = PAGE_ITEM_KEY.exec(itemKey);
  if (!m) return null;
  return { chapterId: Number(m[1]), page: Number(m[2]) };
}

/**
 * Merges `remote` pages into `current` for the same chapter version:
 * - Adopts missing `thumbhash` safely on any page (does not affect layout or keys).
 * - For upcoming pages (`page.index > afterPage`), AND for an unloaded current page
 *   (`page.index === afterPage && loadedPages && !loadedPages.has(page.index)`), adopts newly available
 *   `slices` and fills previously unknown `width`/`height` while keeping earlier and already-loaded pages
 *   strictly layout-stable (zero scroll jump).
 * - Drops removed `slices` (`curHas && !remHas`) on upcoming pages OR any page that has not loaded yet
 *   (`loadedPages ? !loadedPages.has(index) : index >= afterPage`), so pages recover if the server
 *   disables slicing mid-session while already-loaded pages stay untouched.
 * Preserves object and array identity whenever nothing changes.
 */
export function mergePages(
  current: Page[],
  remote: Page[],
  afterPage: number,
  loadedPages?: ReadonlySet<number>,
): Page[] {
  if (!current.length || !remote.length) return current;
  let byIndex: Map<number, Page> | null = null;
  const remoteFor = (cur: Page, i: number): Page | undefined => {
    const at = remote[i];
    if (at && at.index === cur.index) return at;
    byIndex ??= new Map(remote.map((p) => [p.index, p]));
    return byIndex.get(cur.index);
  };

  let out: Page[] | null = null;
  for (let i = 0; i < current.length; i++) {
    const cur = current[i];
    const rem = remoteFor(cur, i);
    if (!rem) {
      if (out) out.push(cur);
      continue;
    }

    const upcoming = cur.index > afterPage;
    const canAdoptLayout = upcoming || (cur.index === afterPage && !!loadedPages && !loadedPages.has(cur.index));
    const nextThumbhash = !cur.thumbhash && rem.thumbhash ? rem.thumbhash : cur.thumbhash;
    const nextWidth = canAdoptLayout && !cur.width && rem.width ? rem.width : cur.width;
    const nextHeight = canAdoptLayout && !cur.height && rem.height ? rem.height : cur.height;

    const curHas = hasSlices(cur);
    const remHas = hasSlices(rem);
    let nextSlices = cur.slices;
    if (!curHas && remHas && canAdoptLayout) {
      nextSlices = rem.slices;
    } else if (curHas && !remHas && (upcoming || (loadedPages ? !loadedPages.has(cur.index) : cur.index >= afterPage))) {
      nextSlices = undefined;
    }

    const changed =
      nextThumbhash !== cur.thumbhash || nextWidth !== cur.width || nextHeight !== cur.height || nextSlices !== cur.slices;
    let next = cur;
    if (changed) {
      next = { ...cur, width: nextWidth, height: nextHeight };
      if (nextThumbhash !== undefined) next.thumbhash = nextThumbhash;
      if (nextSlices !== undefined) next.slices = nextSlices;
      else delete next.slices;
    }

    if (out === null) {
      if (next !== cur) {
        out = current.slice(0, i);
        out.push(next);
      }
    } else {
      out.push(next);
    }
  }
  return out ?? current;
}

/**
 * Applies a fresh background `/api/chapters/:id` response onto an already-open segment:
 * - Offline chapters keep their on-device pages intact and only refresh neighbours/progress.
 * - Online chapters with a newer `version` adopt the entire `remote` chapter.
 * - Online chapters with the same `version` merge upcoming slices/dimensions, drop removed slices on
 *   upcoming/unloaded pages, and adopt missing thumbhashes without disturbing loaded pages.
 */
export function mergeRemoteChapter(
  current: ChapterDetail,
  remote: ChapterDetail,
  opts: { offline: boolean; afterPage: number; loadedPages?: ReadonlySet<number> },
): ChapterDetail {
  if (opts.offline) {
    return {
      ...current,
      series_type: remote.series_type ?? current.series_type,
      progress: remote.progress,
      prev: remote.prev,
      next: remote.next,
    };
  }
  if (remote.version !== current.version) return remote;
  return {
    ...current,
    pages: mergePages(current.pages, remote.pages, opts.afterPage, opts.loadedPages),
    series_type: remote.series_type ?? current.series_type,
    progress: remote.progress,
    prev: remote.prev,
    next: remote.next,
  };
}
