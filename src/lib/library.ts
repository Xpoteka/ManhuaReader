import type { SeriesCard } from './api';

export type LibrarySort = 'title' | 'recent' | 'unread';

/** Search, "unread only" and sorting of the library grid (the server sends it A to Z). */
export function sortSeries(list: SeriesCard[], sort: LibrarySort, query: string, unreadOnly: boolean): SeriesCard[] {
  const q = query.trim().toLowerCase();
  let out = list.filter((s) => (!q || s.title.toLowerCase().includes(q)) && (!unreadOnly || s.unread > 0));
  if (sort === 'recent') out = [...out].sort((a, b) => (b.last_read_at ?? '').localeCompare(a.last_read_at ?? ''));
  if (sort === 'unread') out = [...out].sort((a, b) => b.unread - a.unread);
  return out;
}

