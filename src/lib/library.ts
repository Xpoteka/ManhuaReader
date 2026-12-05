import type { SeriesCard } from './api';

export type LibrarySort = 'title' | 'recent' | 'unread';

/** Search, "unread only" and sorting of a library grid (the server sends it A to Z). */
export function sortSeries(list: SeriesCard[], sort: LibrarySort, query: string, unreadOnly: boolean): SeriesCard[] {
  const q = query.trim().toLowerCase();
  let out = list.filter((s) => (!q || s.title.toLowerCase().includes(q)) && (!unreadOnly || s.unread > 0));
  if (sort === 'recent') out = [...out].sort((a, b) => (b.last_read_at ?? '').localeCompare(a.last_read_at ?? ''));
  if (sort === 'unread') out = [...out].sort((a, b) => b.unread - a.unread);
  return out;
}

/**
 * Whether the server keeps a per-user library (ManhuaScraper 2.4.0+). Older servers ignore
 * `scope=mine` and send the whole server library, without `in_library` on the cards.
 */
export function hasOwnLibrary(list: SeriesCard[]): boolean {
  return list.length === 0 || list.some((s) => typeof s.in_library === 'boolean');
}

/** Puts a series in or out of the user's library in a list already on screen (before the server answers). */
export function withInLibrary<T extends { id: number; in_library?: boolean }>(list: T[], id: number, inLibrary: boolean): T[] {
  return list.map((s) => (s.id === id ? { ...s, in_library: inLibrary } : s));
}

/** "12 unread", "Chapter 40 next", "5 chapters": the line under a cover. */
export function cardSubtitle(s: SeriesCard): string {
  if (s.chapters === 0) return 'No chapters yet';
  if (s.unread > 0) return `${s.unread} unread`;
  return `${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'}`;
}

/** Reading progress through the downloaded chapters, 0 to 1. */
export function readFraction(s: Pick<SeriesCard, 'read' | 'chapters'>): number {
  return s.chapters > 0 ? s.read / s.chapters : 0;
}
