import type { BookCard } from '@/domains/books/model/types';
import type { ListLink, ListStatus } from '@/domains/lists/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import type { IconName } from '@/shared/ui/atoms/icon';

import { holdsExactly, holdsWords, searchWords } from './search';
import { N_, t, tn, translated } from '@/shared/i18n/i18n';
import { genreKey, genreName, oneOfEach } from '@/shared/lib/genres';

/**
 * How the Library is sorted (1.14.0). Each has its natural order; `reverse` flips it.
 * `released`: by the day the newest chapter came out. `added`: by when the newest chapter arrived on the
 * server ("New on the server"). `recent`: only what the reader has read, the last read first.
 */
export type LibrarySort = 'title' | 'released' | 'added' | 'recent' | 'chapters';
/** When the newest chapter came out. */
export type ReleasedWithin = 'any' | 'day' | 'week' | 'month';
/**
 * Where the reader stands with a series or a book (1.14.0), one for each: their own status in My library
 * (Reading, Plan to read, ...), else worked out from what they read; `new`: not in My library and not started.
 */
export type MyState = ListStatus | 'new';
/** One choice of the Staff or Studios filter: a name, and the ids of the people it stands for on the server. */
export type Credited = { name: string; ids: number[]; native?: string };

/**
 * `mine`: My status, one filter since 1.14.0 (before, "My status" and "Reading" stood side by side).
 * `unread`: only what has chapters waiting. `released`: when the newest chapter came out.
 * `tags`: AniList and MangaUpdates tags (1.10.0), a tag on a series page opens the Library with it.
 * `staff`, `studios` (1.14.0): who is credited; within each any one is enough.
 */
export type LibraryFilters = {
  released: ReleasedWithin;
  status: string[];
  types: string[];
  genres: string[];
  mine?: MyState[];
  unread?: boolean;
  tags?: string[];
  /** Manhua, books, audiobooks (1.10.0): the Library mixes them; empty is all of them. */
  media?: MediaKind[];
  /** Only what is saved on this device (apps). */
  onDevice?: boolean;
  /** Only 18+ (1.45.0): counts only while this account shows 18+ (viewFor). */
  adultOnly?: boolean;
  staff?: Credited[];
  studios?: Credited[];
};

/** What a card in the Library is. */
export type MediaKind = 'comics' | 'ebook' | 'audiobook';
export const MEDIA: { value: MediaKind; label: string; icon: IconName }[] = translated([
  { value: 'comics', label: N_('Manhua'), icon: 'library' },
  { value: 'ebook', label: N_('Books'), icon: 'book' },
  { value: 'audiobook', label: N_('Audiobooks'), icon: 'headphones' },
]);

/**
 * A card in the mixed Library (1.10.0): a series, or a book dressed as one so the same filters and sorts
 * work on both. `book` is there for books; `media` says which (missing: a series).
 */
export type LibraryCard = SeriesCard & { media?: MediaKind; book?: BookCard; searchText?: string };
export const mediaOf = (s: Pick<LibraryCard, 'media'>): MediaKind => s.media ?? 'comics';
/** Series and books share ids; this one doesn't. */
export const cardKey = (s: LibraryCard) => (s.book ? `b${s.id}` : `s${s.id}`);

/** A book as a Library card: one "chapter", unread until finished; Just released is when the book came out, New on the server when it arrived. */
export function bookAsCard(b: BookCard): LibraryCard {
  const p = b.progress;
  const done = !!p?.completed;
  return {
    id: b.id,
    title: b.title,
    cover: '',
    type: null,
    status: '',
    year: b.year,
    genres: b.genres,
    adult: b.adult,
    chapters: 1,
    read: done || (p?.fraction ?? 0) > 0 ? 1 : 0,
    unread: done ? 0 : 1,
    last_read_at: p?.updated_at ?? null,
    latest_chapter: null,
    added_at: b.added_at,
    updated_at: b.added_at,
    released_at: b.released_at === undefined ? undefined : (b.released_at ?? b.year),
    next: null,
    in_library: b.in_library,
    my_status: null,
    tags: [],
    media: b.kind,
    book: b,
    searchText: [b.title, ...b.authors, ...b.narrators, b.series ?? ''].join(' ').toLowerCase(),
  };
}

/** The reader's own status for a series in My library, in the order the apps show them. */
export const MY_STATUSES: { value: ListStatus; label: string; icon: IconName }[] = translated([
  { value: 'reading', label: N_('Reading'), icon: 'play' },
  { value: 'planning', label: N_('Plan to read'), icon: 'clock' },
  { value: 'completed', label: N_('Completed'), icon: 'check-all' },
  { value: 'paused', label: N_('Paused'), icon: 'pause' },
  { value: 'dropped', label: N_('Dropped'), icon: 'close' },
]);

export const myStatusLabel = (s: ListStatus | null | undefined) => MY_STATUSES.find((x) => x.value === s)?.label ?? null;

/** The Library's My status filter: the reader's statuses, then what they never touched. */
export const MY_STATES: { value: MyState; label: string }[] = [
  ...MY_STATUSES,
  {
    value: 'new',
    get label() {
      return t('Not started');
    },
  },
];
export const myStateLabel = (s: MyState) => MY_STATES.find((x) => x.value === s)?.label ?? s;

/**
 * Where the reader stands with a card. In My library it is their own status (the server sends it). Elsewhere
 * it follows what they read, the way the server works a status out: Completed once a finished series (or a
 * book) is read to its end, Reading once something is read, else Plan to read on the shelf and Not started off it.
 */
export function myStateOf(s: LibraryCard): MyState {
  if (s.my_status) return s.my_status;
  if (s.chapters > 0 && s.unread === 0 && (s.book || /^(completed|finished)$/i.test(s.status))) return 'completed';
  if (s.read > 0) return 'reading';
  return s.in_library ? 'planning' : 'new';
}

/** Has the reader begun this one (1.45.0)? Anything opened or marked as read counts, finished too, on their shelf or not. */
export const isStarted = (s: Pick<LibraryCard, 'read' | 'last_read_at'>) => s.read > 0 || !!s.last_read_at;

/** What the Library lists: the reader's shelf, everything, or whatever they started, on their shelf or not (1.45.0). */
export type LibraryScope = 'mine' | 'server' | 'started';
/** `scope` is kept with the view since 1.10.0; missing: My library when it has anything. */
export type LibraryView = { sort: LibrarySort; reverse: boolean; filters: LibraryFilters; scope?: LibraryScope | null };

export const NO_FILTERS: LibraryFilters = {
  released: 'any',
  status: [],
  types: [],
  genres: [],
  mine: [],
  unread: false,
  tags: [],
  media: [],
  onDevice: false,
  adultOnly: false,
  staff: [],
  studios: [],
};
export const DEFAULT_VIEW: LibraryView = { sort: 'title', reverse: false, filters: NO_FILTERS };

export const SORTS: { value: LibrarySort; label: string; line: string }[] = translated(
  [
    { value: 'title', label: N_('A to Z'), line: N_('Title') },
    { value: 'released', label: N_('Just released'), line: N_('By the date the newest chapter came out') },
    { value: 'added', label: N_('New on the server'), line: N_('What arrived on the server last, first') },
    { value: 'recent', label: N_('Last read'), line: N_('Only what you have read, the latest first') },
    { value: 'chapters', label: N_('Most chapters'), line: N_('Longest first') },
  ],
  ['label', 'line'],
);

/**
 * The Library's view as any version saved it. Before 1.14.0 there were two filters for where the reader
 * stands, "My status" and "Reading" (`read`): what was picked there carries over to the one My status and
 * to Unread. The "Most unread" order is gone: A to Z instead.
 */
export function savedView(
  v: (Partial<Omit<LibraryView, 'filters'>> & { filters?: Partial<LibraryFilters> & { read?: string } }) | null | undefined,
): LibraryView {
  const { read, ...filters }: LibraryFilters & { read?: string } = { ...NO_FILTERS, ...v?.filters };
  if (read === 'unread') filters.unread = true;
  const was: MyState[] = read === 'new' ? ['new', 'planning'] : read === 'reading' ? ['reading'] : read === 'finished' ? ['completed'] : [];
  if (was.length) filters.mine = [...new Set([...(filters.mine ?? []), ...was])];
  // saved before 1.50.0 under another way of writing it
  filters.genres = oneOfEach(filters.genres);
  filters.tags = oneOfEach(filters.tags ?? []);
  const sort = SORTS.some((o) => o.value === v?.sort) ? v!.sort! : DEFAULT_VIEW.sort;
  return { ...DEFAULT_VIEW, ...v, sort, reverse: sort === v?.sort ? !!v.reverse : false, filters };
}

/** The view as it works now: "Only 18+" is off where 18+ doesn't show, or nothing would be left and nothing would say why. */
export const viewFor = (view: LibraryView, showsAdult: boolean): LibraryView =>
  view.filters.adultOnly && !showsAdult ? { ...view, filters: { ...view.filters, adultOnly: false } } : view;

const DAY = 86_400_000;
const WITHIN: Record<Exclude<ReleasedWithin, 'any'>, number> = { day: DAY, week: 7 * DAY, month: 30 * DAY };

/** A date as the server gives it ("2025-11-30", a full time, a year) in milliseconds; null: none, or not a date. */
function time(v: string | null | undefined): number | null {
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
}

/**
 * When the newest chapter came out (a book: when it was published). Servers before 1.14.0 don't say:
 * there it is when the newest chapter arrived, as "Just released" went by before.
 */
export const releasedOf = (s: LibraryCard): string | null => (s.released_at === undefined ? (s.updated_at ?? null) : s.released_at);
/** When the newest chapter arrived on the server (a series without chapters: when it was found). */
export const arrivedOf = (s: LibraryCard): string | null => s.updated_at ?? s.added_at ?? null;

/** Is one of these genres (or tags) among the names, however either is written (1.50.0)? */
const holds = (names: string[] | undefined, wanted: string[]) => !!names?.length && names.some((n) => wanted.some((w) => w === n || genreKey(w) === genreKey(n)));

/** Is one of these people or studios credited on the card? (The server sends who is: `people`.) */
const credits = (s: LibraryCard, list: Credited[]) => !!s.people?.length && list.some((c) => c.ids.some((id) => s.people!.includes(id)));

/** How many filters are on (each list counts once). */
export function activeFilters(f: LibraryFilters): number {
  return (
    (f.unread ? 1 : 0) +
    (f.released !== 'any' ? 1 : 0) +
    (f.status.length ? 1 : 0) +
    (f.types.length ? 1 : 0) +
    (f.genres.length ? 1 : 0) +
    (f.mine?.length ? 1 : 0) +
    (f.tags?.length ? 1 : 0) +
    (f.media?.length ? 1 : 0) +
    (f.staff?.length ? 1 : 0) +
    (f.studios?.length ? 1 : 0) +
    (f.onDevice ? 1 : 0) +
    (f.adultOnly ? 1 : 0)
  );
}

/** A series passes when it matches every filter that is on; within a list (genres, ...) any one value is enough. */
export function matches(s: LibraryCard, f: LibraryFilters, now = Date.now()): boolean {
  if (f.media?.length && !f.media.includes(mediaOf(s))) return false;
  if (f.unread && !(s.unread > 0)) return false;
  if (f.adultOnly && !s.adult) return false;
  if (f.mine?.length && !f.mine.includes(myStateOf(s))) return false;
  if (f.released !== 'any') {
    const v = releasedOf(s);
    const at = time(v);
    // a day without a time ("2025-11-30") counts until that day is over
    if (at === null || !(now - at <= WITHIN[f.released] + (v!.length <= 10 ? DAY : 0))) return false;
  }
  if (f.status.length && !f.status.includes(normal(s.status))) return false;
  if (f.types.length && !f.types.includes(normal(s.type))) return false;
  if (f.genres.length && !holds(s.genres, f.genres)) return false;
  // a tag can also be a genre (MangaUpdates' categories): either counts
  if (f.tags?.length && !holds(s.tags, f.tags) && !holds(s.genres, f.tags)) return false;
  if (f.staff?.length && !credits(s, f.staff)) return false;
  if (f.studios?.length && !credits(s, f.studios)) return false;
  return true;
}

const normal = (v: string | null | undefined) => (v ?? '').trim().toLowerCase() || 'unknown';

/** "ongoing" -> "Ongoing", "manhwa" -> "Manhwa". */
export const labelOf = (v: string) => (v === 'unknown' ? t('Not known') : t(v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')));

/** The values a list of series has for status, type and genre, most common first, with their counts. */
export function filterChoices(all: LibraryCard[]): {
  status: [string, number][];
  types: [string, number][];
  genres: [string, number][];
  mine: [MyState, number][];
  tags: [string, number][];
  media: [MediaKind, number][];
} {
  // status and type say something about series only: a book has neither
  const list = all.filter((s) => mediaOf(s) === 'comics');
  const count = (pick: (s: SeriesCard) => string[]) => {
    const m = new Map<string, number>();
    for (const s of list) for (const v of pick(s)) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  // (one name per genre: the app's own way of writing it, else the most common one)
  const named = (pick: (s: SeriesCard) => string[] | undefined, from: LibraryCard[]): [string, number][] => {
    const m = new Map<string, { n: number; ways: Map<string, number> }>();
    for (const s of from) {
      const own = new Map((pick(s) ?? []).map((v) => [genreKey(v), v]));
      for (const [k, v] of own) {
        const e = m.get(k) ?? m.set(k, { n: 0, ways: new Map() }).get(k)!;
        e.n++;
        e.ways.set(v, (e.ways.get(v) ?? 0) + 1);
      }
    }
    return [...m.values()]
      .map((e): [string, number] => [genreName([...e.ways].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]), e.n])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const mine = new Map<MyState, number>();
  for (const s of all) mine.set(myStateOf(s), (mine.get(myStateOf(s)) ?? 0) + 1);
  return {
    status: count((s) => [normal(s.status)]),
    types: count((s) => [normal(s.type)]),
    genres: named((s) => s.genres, all),
    // where the reader stands: always in this order, only those something has
    mine: MY_STATES.map((m): [MyState, number] => [m.value, mine.get(m.value) ?? 0]).filter(([, n]) => n > 0),
    tags: named((s) => s.tags, list),
    media: MEDIA.map((m): [MediaKind, number] => [m.value, all.filter((s) => mediaOf(s) === m.value).length]).filter(([, n]) => n > 0),
  };
}

/** A to Z, numbers in order ("Vol 2" before "Vol 10"); one collator, not a new one for each of thousands of comparisons. */
let collator: Intl.Collator | null = null;
const collate = (a: string, b: string) => (collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })).compare(a, b);
/** A title as A to Z files it: without the quote marks, brackets and dots it may open with (1.47.0). */
export function titleKey(title: string): string {
  const c = title.charCodeAt(0);
  if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57)) return title;
  return title.replace(/^[^\p{L}\p{N}]+/u, '') || title;
}
export const compareTitles = (a: string, b: string) => collate(titleKey(a), titleKey(b)) || collate(a, b);

const asCards = new WeakMap<BookCard, LibraryCard>();
/** bookAsCard, the same card each time for the same book (so the Library's tiles for it don't draw again). */
export const cardOfBook = (b: BookCard): LibraryCard => {
  let c = asCards.get(b);
  if (!c) asCards.set(b, (c = bookAsCard(b)));
  return c;
};

/** Series and books in one list, A to Z (what applyView's sorts keep for ties). */
export function mixCards(series: SeriesCard[], books: BookCard[]): LibraryCard[] {
  if (!books.length) return series;
  const all: LibraryCard[] = [...series, ...books.map(cardOfBook)];
  return all.sort((a, b) => compareTitles(a.title, b.title));
}

/** A to Z goes up; every other sort's own order is biggest or newest first. */
export const isAscending = (v: Pick<LibraryView, 'sort' | 'reverse'>) => (v.sort === 'title' ? !v.reverse : v.reverse);
export const reverseFor = (sort: LibrarySort, ascending: boolean) => (sort === 'title' ? !ascending : ascending);

/**
 * Search, filters and sorting of a library grid (the server sends it A to Z), all three together (1.15.0:
 * the app's search is the Library's). The search matches titles, every word of it (search.ts); `found` adds
 * the series the server's search found by other titles, people and tags.
 */
export function applyView<T extends LibraryCard>(list: T[], view: LibraryView, query = '', now = Date.now(), found?: Set<number>): T[] {
  const words = searchWords(query);
  const hit = (s: T) => holdsWords(s, words) || (!s.book && !!found?.has(s.id));
  const out = list.filter((s) => (!words.length || hit(s)) && matches(s, view.filters, now));
  // what each order goes by; null: nothing to go by
  const keys: Record<LibrarySort, ((s: T) => number | null) | null> = {
    title: null,
    released: (s) => time(releasedOf(s)),
    added: (s) => time(arrivedOf(s)),
    recent: (s) => time(s.last_read_at),
    chapters: (s) => s.chapters,
  };
  const key = keys[view.sort];
  if (!key) return exactFirst(view.reverse ? [...out].reverse() : out, words, found);
  // released the same day: what arrived last first
  const second = view.sort === 'released' ? (s: T) => time(arrivedOf(s)) ?? 0 : () => 0;
  const keyed = out.map((s) => ({ s, k: key(s), k2: second(s) }));
  // biggest or newest first; ties keep A to Z
  const known = keyed.filter((x) => x.k !== null).sort((a, b) => b.k! - a.k! || b.k2 - a.k2);
  if (view.reverse) known.reverse();
  // Last read lists only what was read, but a search still finds the rest; what has no date comes last,
  // whichever way round
  const rest = view.sort === 'recent' && !words.length ? [] : keyed.filter((x) => x.k === null);
  return exactFirst([...known, ...rest].map((x) => x.s), words, found);
}

/** A search's list: what holds the words as typed first, then what the fuzzy search found, each in the sort's order. */
function exactFirst<T extends LibraryCard>(list: T[], words: string[], found?: Set<number>): T[] {
  if (!words.length) return list;
  const exact = list.filter((s) => holdsExactly(s, words) || (!s.book && !!found?.has(s.id)));
  if (exact.length === list.length) return list;
  const set = new Set(exact);
  return [...exact, ...list.filter((s) => !set.has(s))];
}

/**
 * The choices of the Staff or the Studios filter for the cards on show: those credited there, the most
 * credited first, each with how many of the cards credit them.
 */
export function creditChoices(names: Credited[], cards: LibraryCard[]): { who: Credited; count: number }[] {
  const seriesOf = new Map<number, number[]>();
  cards.forEach((s, i) => {
    for (const id of s.people ?? []) (seriesOf.get(id) ?? seriesOf.set(id, []).get(id)!).push(i);
  });
  const out: { who: Credited; count: number }[] = [];
  for (const who of names) {
    const count = who.ids.length === 1 ? (seriesOf.get(who.ids[0])?.length ?? 0) : new Set(who.ids.flatMap((id) => seriesOf.get(id) ?? [])).size;
    if (count) out.push({ who, count });
  }
  return out.sort((a, b) => b.count - a.count || compareTitles(a.who.name, b.who.name));
}

/** The same choice? (A studio's ids can grow as people join it; its name stays.) */
export const sameCredit = (a: Credited, b: Credited) => a.name === b.name;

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

/**
 * The linked sites where taking this series off the shelf changes its entry too (the server's takeOff, listsync.ts):
 * not where My library isn't added to the list, where 18+ (or the rest) is left out, or once it is completed or dropped.
 */
export function sitesTouched(links: ListLink[], s: Pick<SeriesCard, 'adult' | 'my_status'>): string[] {
  if (s.my_status === 'completed' || s.my_status === 'dropped') return [];
  const syncs = (l: ListLink) => (s.adult ? l.content !== 'safe' && l.sync_adult !== false : l.content !== 'adult');
  return [...new Set(links.filter((l) => l.linked && l.add_to_list && syncs(l)).map((l) => l.name))];
}

/**
 * What to ask before taking something off the shelf (1.45.0): one slip of the finger did it before. Only a series
 * has a status to lose, and an entry on the reader's linked lists (`sites`).
 */
export const removalQuestion = (title: string, what: 'series' | 'book', sites: string[] = []) => ({
  title: t('Remove from my library?'),
  text: [
    what === 'series'
      ? t('{title} leaves your library. Your place is kept, the status you gave it is not.', { title })
      : t('{title} leaves your library. Your place is kept.', { title }),
    ...(sites.length ? [t('On {sites} it is marked Dropped, or taken off your list if you never read any of it.', { sites: sites.join(', ') })] : []),
  ].join(' '),
  ok: t('Remove'),
  destructive: true,
});

/** "12 unread", "Chapter 40 next", "5 chapters": the line under a cover. */
export function cardSubtitle(s: SeriesCard): string {
  if (s.chapters === 0) return t('No chapters yet');
  if (s.unread > 0) return tn('{n} unread', s.unread);
  return tn('{n} chapters', s.chapters);
}

/** Reading progress through the downloaded chapters, 0 to 1. */
export function readFraction(s: Pick<SeriesCard, 'read' | 'chapters'>): number {
  return s.chapters > 0 ? s.read / s.chapters : 0;
}
