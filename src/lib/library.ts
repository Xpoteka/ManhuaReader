import type { ListStatus, SeriesCard } from './api';
import type { IconName } from '@/components/ui/icon';

/** How the Library is sorted. Each has its natural order; `reverse` flips it. */
export type LibrarySort = 'title' | 'released' | 'recent' | 'unread' | 'chapters' | 'added';
/** Reading state: anything, with unread chapters, not started, started and not finished, all read. */
export type ReadState = 'any' | 'unread' | 'new' | 'reading' | 'finished';
/** When the newest chapter arrived. */
export type ReleasedWithin = 'any' | 'day' | 'week' | 'month';

/**
 * `mine`: the reader's own statuses (Reading, Plan to read, ...); missing in views saved before 1.7.0.
 * `tags`: AniList and MangaUpdates tags (1.8.0), a tag on a series page opens the Library with it.
 */
export type LibraryFilters = {
  read: ReadState;
  released: ReleasedWithin;
  status: string[];
  types: string[];
  genres: string[];
  mine?: ListStatus[];
  tags?: string[];
};

/** The reader's own status for a series in My library, in the order the apps show them. */
export const MY_STATUSES: { value: ListStatus; label: string; icon: IconName }[] = [
  { value: 'reading', label: 'Reading', icon: 'play' },
  { value: 'planning', label: 'Plan to read', icon: 'clock' },
  { value: 'completed', label: 'Completed', icon: 'check-all' },
  { value: 'paused', label: 'Paused', icon: 'pause' },
  { value: 'dropped', label: 'Dropped', icon: 'close' },
];

export const myStatusLabel = (s: ListStatus | null | undefined) => MY_STATUSES.find((x) => x.value === s)?.label ?? null;
export type LibraryView = { sort: LibrarySort; reverse: boolean; filters: LibraryFilters };

export const NO_FILTERS: LibraryFilters = { read: 'any', released: 'any', status: [], types: [], genres: [], mine: [], tags: [] };
export const DEFAULT_VIEW: LibraryView = { sort: 'title', reverse: false, filters: NO_FILTERS };

export const SORTS: { value: LibrarySort; label: string; line: string }[] = [
  { value: 'title', label: 'A to Z', line: 'Title' },
  { value: 'released', label: 'Just released', line: 'Newest chapter first' },
  { value: 'recent', label: 'Last read', line: 'What you read last first' },
  { value: 'unread', label: 'Most unread', line: 'Most chapters waiting first' },
  { value: 'chapters', label: 'Most chapters', line: 'Longest first' },
  { value: 'added', label: 'New on the server', line: 'Latest arrivals first' },
];

const DAY = 86_400_000;
const WITHIN: Record<Exclude<ReleasedWithin, 'any'>, number> = { day: DAY, week: 7 * DAY, month: 30 * DAY };

const readStateOf = (s: SeriesCard): Exclude<ReadState, 'any' | 'unread'> => (s.chapters > 0 && s.unread === 0 ? 'finished' : s.read > 0 ? 'reading' : 'new');

/** How many filters are on (each list counts once). */
export function activeFilters(f: LibraryFilters): number {
  return (
    (f.read !== 'any' ? 1 : 0) +
    (f.released !== 'any' ? 1 : 0) +
    (f.status.length ? 1 : 0) +
    (f.types.length ? 1 : 0) +
    (f.genres.length ? 1 : 0) +
    (f.mine?.length ? 1 : 0) +
    (f.tags?.length ? 1 : 0)
  );
}

/** A series passes when it matches every filter that is on; within a list (genres, ...) any one value is enough. */
export function matches(s: SeriesCard, f: LibraryFilters, now = Date.now()): boolean {
  if (f.read === 'unread' && !(s.unread > 0)) return false;
  if (f.read !== 'any' && f.read !== 'unread' && readStateOf(s) !== f.read) return false;
  if (f.released !== 'any') {
    const at = s.updated_at ? Date.parse(s.updated_at) : NaN;
    if (!(now - at <= WITHIN[f.released])) return false;
  }
  if (f.status.length && !f.status.includes(normal(s.status))) return false;
  if (f.types.length && !f.types.includes(normal(s.type))) return false;
  if (f.genres.length && !s.genres.some((g) => f.genres.includes(g))) return false;
  if (f.mine?.length && !(s.my_status && f.mine.includes(s.my_status))) return false;
  // a tag can also be a genre (MangaUpdates' categories): either counts
  if (f.tags?.length && !f.tags.some((t) => s.tags?.includes(t) || s.genres.includes(t))) return false;
  return true;
}

const normal = (v: string | null | undefined) => (v ?? '').trim().toLowerCase() || 'unknown';

/** "ongoing" -> "Ongoing", "manhwa" -> "Manhwa". */
export const labelOf = (v: string) => (v === 'unknown' ? 'Not known' : v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' '));

/** The values a list of series has for status, type and genre, most common first, with their counts. */
export function filterChoices(list: SeriesCard[]): {
  status: [string, number][];
  types: [string, number][];
  genres: [string, number][];
  mine: [ListStatus, number][];
  tags: [string, number][];
} {
  const count = (pick: (s: SeriesCard) => string[]) => {
    const m = new Map<string, number>();
    for (const s of list) for (const v of pick(s)) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  return {
    status: count((s) => [normal(s.status)]),
    types: count((s) => [normal(s.type)]),
    genres: count((s) => s.genres),
    // the reader's own statuses: always in this order, only those some series has
    mine: MY_STATUSES.map((m): [ListStatus, number] => [m.value, list.filter((s) => s.my_status === m.value).length]).filter(([, n]) => n > 0),
    tags: count((s) => s.tags ?? []),
  };
}

/**
 * Search, filters and sorting of a library grid (the server sends it A to Z). The search matches titles;
 * `found` adds the series the server's search found by other titles, people and tags.
 */
export function applyView(list: SeriesCard[], view: LibraryView, query = '', now = Date.now(), found?: Set<number>): SeriesCard[] {
  const q = query.trim().toLowerCase();
  const out = list.filter((s) => (!q || s.title.toLowerCase().includes(q) || !!found?.has(s.id)) && matches(s, view.filters, now));
  const by = (key: (s: SeriesCard) => string | number) => (a: SeriesCard, b: SeriesCard) => {
    const x = key(a);
    const y = key(b);
    return x < y ? 1 : x > y ? -1 : 0; // biggest or newest first; ties keep A to Z
  };
  const cmp: Record<LibrarySort, ((a: SeriesCard, b: SeriesCard) => number) | null> = {
    title: null,
    released: by((s) => s.updated_at ?? ''),
    recent: by((s) => s.last_read_at ?? ''),
    unread: by((s) => s.unread),
    chapters: by((s) => s.chapters),
    added: by((s) => s.added_at ?? ''),
  };
  const sorter = cmp[view.sort];
  const sorted = sorter ? [...out].sort(sorter) : out;
  return view.reverse ? [...sorted].reverse() : sorted;
}

/** The older call: search, "unread only" and a sort. */
export function sortSeries(list: SeriesCard[], sort: LibrarySort, query: string, unreadOnly: boolean): SeriesCard[] {
  return applyView(list, { sort, reverse: false, filters: { ...NO_FILTERS, read: unreadOnly ? 'unread' : 'any' } }, query);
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
