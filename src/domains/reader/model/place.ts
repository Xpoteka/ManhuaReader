/** Which place counts: the one kept on this device, the server's, or the one in a saved copy. Pure, unit tested. */
import type { ChapterBrief, Progress } from './types';

/** A chapter's place as this device keeps it (services/progress.ts). */
export type KeptPlace = {
  page: number;
  offset?: number;
  pages: number | null;
  completed?: boolean;
  /** When it was read here (ms). */
  at: number;
  /** The server has it. */
  sent?: boolean;
};

/** A place not sent yet gives way to the server's only when that is clearly newer: the clocks may differ. */
const CLOCK_SLACK_MS = 60_000;

const asProgress = (p: KeptPlace, completed = !!p.completed): Progress => ({
  page: p.page,
  offset: p.offset ?? null,
  pages: p.pages,
  completed,
  updated_at: new Date(p.at).toISOString(),
});

/**
 * Where a chapter opens. `kept`: this device's place, read before the server was asked. `server`: its answer
 * (null: never read; undefined: no answer). `copy`: the place in a saved chapter, from when it was downloaded.
 */
export function openingPlace(kept: KeptPlace | null, server: Progress | null | undefined, copy: Progress | null = null): Progress | null {
  if (kept && !kept.sent) {
    const newer = server?.updated_at && Date.parse(server.updated_at) > kept.at + CLOCK_SLACK_MS;
    return newer ? server : asProgress(kept);
  }
  if (server !== undefined) return server;
  if (kept && !(copy?.updated_at && Date.parse(copy.updated_at) > kept.at + CLOCK_SLACK_MS)) return asProgress(kept);
  return copy;
}

type WithChapters<C extends ChapterBrief> = {
  chapter_list: C[];
  chapters: number;
  read: number;
  unread: number;
  last_read_at: string | null;
  next: ChapterBrief | null;
};

/** Where to continue: the same rule as the server's `nextUp` (server/reading.ts). */
function nextUp<C extends ChapterBrief>(list: C[]): C | null {
  let last = -1;
  list.forEach((c, i) => {
    if (c.progress && (c.progress.completed || c.progress.page > 0)) last = i;
  });
  if (last < 0) return list[0] ?? null;
  if (!list[last].progress!.completed) return list[last];
  return list.slice(last + 1).find((c) => !c.progress?.completed) ?? null;
}

/** A series with the places read here since it was loaded; the same object when there are none. */
export function withPlaces<C extends ChapterBrief, S extends WithChapters<C>>(series: S & { chapter_list: C[] }, places: ReadonlyMap<number, KeptPlace>): S {
  if (!places.size || !series.chapter_list.some((c) => places.has(c.id))) return series;
  let latest = series.last_read_at;
  const list = series.chapter_list.map((c) => {
    const p = places.get(c.id);
    if (!p) return c;
    const progress = asProgress(p, p.completed ?? c.progress?.completed ?? false);
    if (!latest || progress.updated_at! > latest) latest = progress.updated_at;
    return { ...c, progress };
  });
  const read = list.filter((c) => c.progress?.completed).length;
  return { ...series, chapter_list: list, read, unread: list.length - read, last_read_at: latest, next: nextUp(list) };
}
