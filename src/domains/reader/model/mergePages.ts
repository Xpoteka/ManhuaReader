/**
 * Merges newly available server page metadata (tall-strip `slices`, `thumbhash`, and previously
 * unknown dimensions) from a fresh `/api/chapters/:id` response into an already-open chapter without
 * shifting layout at or above the page currently being read. Pure, unit tested.
 */
import type { ChapterDetail, Page } from './types';

const hasSlices = (p: Page): boolean => !!p.slices && p.slices.length > 1;

/**
 * Merges `remote` pages into `current` for the same chapter version:
 * - Adopts missing `thumbhash` safely on any page (does not affect layout or keys).
 * - Strictly for upcoming pages (`page.index > afterPage`), adopts newly available `slices`,
 *   drops stale `slices` stripped by the server, and fills previously unknown `width`/`height`.
 * Preserves object and array identity whenever nothing changes.
 */
export function mergePages(current: Page[], remote: Page[], afterPage: number): Page[] {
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
    const nextThumbhash = !cur.thumbhash && rem.thumbhash ? rem.thumbhash : cur.thumbhash;
    const nextWidth = upcoming && !cur.width && rem.width ? rem.width : cur.width;
    const nextHeight = upcoming && !cur.height && rem.height ? rem.height : cur.height;

    let nextSlices = cur.slices;
    if (upcoming) {
      const curHas = hasSlices(cur);
      const remHas = hasSlices(rem);
      if (!curHas && remHas) nextSlices = rem.slices;
      else if (curHas && !remHas) nextSlices = undefined;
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
 * - Online chapters with the same `version` merge upcoming slices/dimensions and missing thumbhashes
 *   without disturbing pages at or above `afterPage`.
 */
export function mergeRemoteChapter(
  current: ChapterDetail,
  remote: ChapterDetail,
  opts: { offline: boolean; afterPage: number },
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
    pages: mergePages(current.pages, remote.pages, opts.afterPage),
    series_type: remote.series_type ?? current.series_type,
    progress: remote.progress,
    prev: remote.prev,
    next: remote.next,
  };
}
