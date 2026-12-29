/** Home's line and its rows of picks. Pure functions, unit tested. */
import type { BookCard, BookKind } from '@/domains/books/model/types';
import type { ForYouAnswer, ForYouPick } from './types';
import type { SeriesCard } from '@/domains/series/model/types';
import { formatLabel } from '@/domains/books/model/books';
import { dayLabel, monthLabel } from '@/shared/lib/dates';
import { applyView, arrivedOf, cardOfBook, mixCards, NO_FILTERS, releasedOf, type LibraryCard } from '@/domains/library/model/library';
import type { MoreKind } from '@/domains/library/model/links';
import { t, tn } from '@/shared/i18n/i18n';
import { genreKey } from '@/shared/lib/genres';

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h >= 5 && h < 12) return t('Good morning');
  if (h >= 12 && h < 18) return t('Good afternoon');
  return t('Good evening');
}

/**
 * Discover: series on the server that are not on the shelf, closest first to the genres of what the reader
 * keeps (a genre counts as often as it appears on the shelf). Ties keep the server's A to Z order.
 */
export function discover(server: SeriesCard[], shelf: SeriesCard[], limit = 20): SeriesCard[] {
  const weight = new Map<string, number>();
  for (const s of shelf) for (const g of s.genres) weight.set(genreKey(g), (weight.get(genreKey(g)) ?? 0) + 1);
  const mine = new Set(shelf.map((s) => s.id));
  return server
    .filter((s) => !mine.has(s.id) && !s.in_library && s.chapters > 0)
    .map((s, i) => ({ s, i, score: s.genres.reduce((n, g) => n + (weight.get(genreKey(g)) ?? 0), 0) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.s);
}

/**
 * For you (1.23.0): the server's picks for this reader, in its order, as the cards of `list` (what is not in
 * the list, such as a series that just went away, is left out), each with why it is there.
 */
export function fromPicks<T extends { id: number }>(picks: ForYouPick[], list: T[]): { item: T; reason: string }[] {
  const byId = new Map(list.map((x) => [x.id, x]));
  const out: { item: T; reason: string }[] = [];
  for (const p of picks) {
    const item = byId.get(p.id);
    if (item) out.push({ item, reason: p.reason });
  }
  return out;
}

/** The short line beside a Discover row's title: picked for the reader, and the mood they seem to be in. */
export function forYouNote(answer: ForYouAnswer | null | undefined, fallback: string): string {
  if (!answer) return fallback;
  return answer.mood
    ? t('Picked for you, leaning {mood} like your last reads', { mood: answer.mood.label.toLowerCase() })
    : t('Picked for you from what you read');
}

/** Short reads: series under 10 chapters that the reader has not started, fewest first. */
export function shortReads(server: SeriesCard[], limit = 20): SeriesCard[] {
  return server
    .filter((s) => s.chapters > 0 && s.chapters < 10 && s.read === 0)
    .sort((a, b) => a.chapters - b.chapters)
    .slice(0, limit);
}

/** Read again: shelf series with everything read, most recently read first. */
export function readAgain(shelf: SeriesCard[], limit = 20): SeriesCard[] {
  return shelf
    .filter((s) => s.chapters > 0 && s.unread === 0)
    .sort((a, b) => (b.last_read_at ?? '').localeCompare(a.last_read_at ?? ''))
    .slice(0, limit);
}

/** Home's line under the greeting: "2 new chapters today, 14 waiting on your shelf". */
export function homeLine(newToday: number, waiting: number): string {
  const parts: string[] = [];
  if (newToday) parts.push(tn('{n} new chapters today', newToday));
  if (waiting) parts.push(tn('{n} waiting on your shelf', waiting));
  if (!parts.length) return t('Everything on your shelf is read');
  return parts.join(', ');
}

// ---------------------------------------------------------------- 1.8.0: one Continue row, mixed rows

/** Something open: a series being read or a book in progress, with when it was last touched. */
export type OpenItem = { kind: 'series'; s: SeriesCard; at: string } | { kind: 'book'; b: BookCard; at: string };

/**
 * Continue: the series and books in progress in one list, the last touched first. The first is the Bookmark,
 * the rest go two to a column beside it.
 */
export function continueItems(series: SeriesCard[], books: BookCard[]): OpenItem[] {
  const out: OpenItem[] = [
    ...series.map((s) => ({ kind: 'series' as const, s, at: s.last_read_at ?? '' })),
    ...books.filter((b) => b.progress && !b.progress.completed).map((b) => ({ kind: 'book' as const, b, at: b.progress?.updated_at ?? '' })),
  ];
  // stable: series keep the server's order among themselves when times tie
  return out
    .map((x, i) => ({ x, i }))
    .sort((a, b) => b.x.at.localeCompare(a.x.at) || a.i - b.i)
    .map(({ x }) => x);
}

/** Pairs for the columns of two beside the Bookmark: [[a, b], [c, d], [e]]. */
export function pairs<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

// ---------------------------------------------------------------- 1.17.0: Just released, New on the server

const hasDate = (v: string | null) => !!v && !Number.isNaN(Date.parse(v));
/** Something to show for it: a book, or a series with chapters. */
const hasContent = (c: LibraryCard) => !!c.book || c.chapters > 0;

/** How long something counts as just released. */
const RECENT_MS = 90 * 86_400_000;
/** Covers in a row; its page ("See more") has the rest. */
const ROW = 20;

/**
 * Just released: series and books whose newest chapter (a book: the book) came out in the last three months,
 * the latest first, in the order of the Library's "Just released". What has no date is left out.
 */
export function justReleased<T extends LibraryCard>(cards: T[], limit = ROW, now = Date.now()): T[] {
  const dated = cards.filter((c) => hasContent(c) && hasDate(releasedOf(c)) && now - Date.parse(releasedOf(c)!) <= RECENT_MS);
  return applyView(dated, { sort: 'released', reverse: false, filters: NO_FILTERS }).slice(0, limit);
}

/** When a title was added to the server; a new chapter of it doesn't count (that is Just released). */
const addedOf = (c: LibraryCard): string | null => c.added_at ?? arrivedOf(c);

/**
 * New on the server: titles by the day they were added. Newer days first; within a day the latest first, two
 * series to a book, so a pile of books imported at once doesn't hide the series (and the other way round).
 */
export function newOnServer<T extends LibraryCard>(cards: T[], limit = ROW): T[] {
  const days = new Map<string, { series: { c: T; at: string }[]; books: { c: T; at: string }[] }>();
  for (const c of cards) {
    const at = hasContent(c) ? addedOf(c) : null;
    if (!at) continue;
    const k = at.slice(0, 10);
    const d = days.get(k) ?? days.set(k, { series: [], books: [] }).get(k)!;
    (c.book ? d.books : d.series).push({ c, at });
  }
  const newest = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);
  const out: T[] = [];
  for (const k of [...days.keys()].sort().reverse()) {
    const d = days.get(k)!;
    const s = d.series.sort(newest);
    const bk = d.books.sort(newest);
    let i = 0;
    let j = 0;
    while (i < s.length || j < bk.length) {
      for (let n = 0; n < 2 && i < s.length; n++) out.push(s[i++].c);
      if (j < bk.length) out.push(bk[j++].c);
    }
  }
  return out.slice(0, limit);
}

/**
 * A date for the second line under a cover, kept short: "today", "yesterday", "Monday", "3 Dec", in another
 * year "Nov 2025"; a year alone stays a year. A day without a time ("2025-11-30") is that day wherever the
 * reader is.
 */
export function whenLine(v: string | null, now = new Date()): string {
  if (!v) return '';
  if (/^\d{4}$/.test(v)) return v;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v;
  const d = new Date(iso);
  if (d.getFullYear() !== now.getFullYear() && now.getTime() - d.getTime() > 7 * 86_400_000) return monthLabel(d);
  const day = dayLabel(iso, now);
  return day === t('Today') || day === t('Yesterday') ? day.toLowerCase() : day;
}

const line = (what: string | null | undefined, when: string) => [what, when].filter(Boolean).join(', ');
/** Under a cover in Just released: "Chapter 12, today", "Audiobook, 2019". */
export const releasedLine = (c: LibraryCard, now = new Date()) => line(c.book ? formatLabel(c.book) : c.released_chapter, whenLine(releasedOf(c), now));
/** Under a cover in New on the server: "12 chapters, yesterday", "EPUB, today". */
export const arrivedLine = (c: LibraryCard, now = new Date()) => line(c.book ? formatLabel(c.book) : tn('{n} chapters', c.chapters), whenLine(addedOf(c), now));

/** One title whatever its format or spelling: the comic, the ebook and the audiobook of it are the same one. */
const titleKey = (title: string) => title.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || title;

type Picked<T> = { item: T; reason: string };
export type DiscoveryRows = {
  released: LibraryCard[];
  arrived: LibraryCard[];
  discover: Picked<SeriesCard>[];
  ebooks: Picked<BookCard>[];
  audiobooks: Picked<BookCard>[];
  short: SeriesCard[];
};

/** Home's rows to find something in (1.50.0): from top to bottom, a title a row above shows is left out of the next. */
export function discoveryRows(series: SeriesCard[], books: BookCard[], picks: ForYouAnswer | null, now = Date.now()): DiscoveryRows {
  const cards = mixCards(series, books);
  // on a small server a row takes only its share, or the first two would leave nothing to discover
  const most = Math.min(ROW, Math.max(4, Math.ceil(cards.length / 4)));
  const shown = new Set<string>();
  function once<T>(list: T[], title: (x: T) => string, limit = ROW): T[] {
    const out: T[] = [];
    for (const x of list) {
      const k = titleKey(title(x));
      if (out.length >= limit) break;
      if (shown.has(k)) continue;
      shown.add(k);
      out.push(x);
    }
    return out;
  }
  const all = Number.POSITIVE_INFINITY;
  const plain = <T>(list: T[]): Picked<T>[] => list.map((item) => ({ item, reason: '' }));
  const byTitle = (x: { title: string }) => x.title;
  const byItem = (x: Picked<{ title: string }>) => x.item.title;
  const shelf = series.filter((s) => s.in_library);
  // (in this order: each leaves out what the ones before it show)
  const released = once(justReleased(cards, all, now), byTitle, most);
  const arrived = once(newOnServer(cards, all), byTitle, most);
  const found = once(picks ? fromPicks(picks.series, series) : plain(discover(series, shelf, all)), byItem);
  const ebooks = once(picks ? fromPicks(picks.ebooks, books) : plain(discoverBooks(books, 'ebook', all)), byItem);
  const audiobooks = once(picks ? fromPicks(picks.audiobooks, books) : plain(discoverBooks(books, 'audiobook', all)), byItem);
  const short = once(shortReads(series.filter((s) => !s.in_library), all), byTitle);
  return { released, arrived, discover: found, ebooks, audiobooks, short };
}

/** How long a row's own page ("See more") gets. */
const WHOLE = 1000;

/** A Home row in full, for its own page: the same picks in the same order as the row, only more of them. */
export function moreList(kind: MoreKind, series: SeriesCard[], books: BookCard[], picks?: ForYouAnswer | null, now = Date.now()): LibraryCard[] {
  const shelf = series.filter((s) => s.in_library);
  // For you (1.23.0): the server's own picks for this reader, when it has them
  if (picks && kind === 'discover') return fromPicks(picks.series, series).map((x) => x.item);
  if (picks && kind === 'discover-books') return fromPicks(picks.ebooks, books).map((x) => cardOfBook(x.item));
  if (picks && kind === 'discover-audiobooks') return fromPicks(picks.audiobooks, books).map((x) => cardOfBook(x.item));
  switch (kind) {
    case 'just-released':
      return justReleased(mixCards(series, books), WHOLE, now);
    case 'new-on-server':
      return newOnServer(mixCards(series, books), WHOLE);
    case 'discover':
      return discover(series, shelf, WHOLE);
    case 'discover-books':
      return discoverBooks(books, 'ebook', WHOLE).map(cardOfBook);
    case 'discover-audiobooks':
      return discoverBooks(books, 'audiobook', WHOLE).map(cardOfBook);
    case 'short-reads':
      return shortReads(
        series.filter((s) => !s.in_library),
        WHOLE,
      );
    case 'read-again':
      return readAgain(shelf, WHOLE);
  }
}

/** The place of a book in its series: what the server says, else what its title says ("Vol. 4", "Book 2", "#3"). */
export function volumeOf(b: Pick<BookCard, 'series' | 'series_index' | 'title'>): number | null {
  if (!b.series) return null;
  if (b.series_index !== null && b.series_index !== undefined) return b.series_index;
  const m = /(?:\bbook|\bvol(?:ume)?\.?|#)\s*(\d+(?:\.\d+)?)/i.exec(b.title);
  return m ? Number(m[1]) : null;
}

/**
 * Of each book series only the volume the reader comes to next: the one after the last they finished, or the
 * first. Nothing when that one is not on the server or is open already. (As firstVolumes in server/foryou.ts.)
 */
export function nextVolumes(all: BookCard[]): (b: BookCard) => boolean {
  const done = new Map<string, number>();
  const volumes = new Map<string, number[]>();
  for (const b of all) {
    const v = volumeOf(b);
    if (v === null) continue;
    const k = b.series!.toLowerCase();
    volumes.set(k, [...(volumes.get(k) ?? []), v]);
    if (b.progress?.completed) done.set(k, Math.max(done.get(k) ?? -Infinity, v));
  }
  const next = new Map<string, number | undefined>();
  for (const [k, list] of volumes) {
    const last = done.get(k);
    const after = list.filter((v) => (last === undefined ? v <= 1 : v > last && v <= last + 1));
    next.set(k, last === undefined && after.includes(1) ? 1 : after.length ? Math.min(...after) : undefined);
  }
  return (b) => {
    const v = volumeOf(b);
    return v === null || next.get(b.series!.toLowerCase()) === v;
  };
}

/**
 * Discover for books: books of one kind not on the shelf and not started, closest first to what the reader
 * keeps or reads in either kind: the same series counts most, then the same author, then each shared genre.
 * Ties go to the newest arrival.
 */
export function discoverBooks(all: BookCard[], kind: BookKind, limit = 20): BookCard[] {
  const mine = all.filter((b) => b.in_library || (b.progress && (b.progress.fraction > 0 || b.progress.completed)));
  const genres = new Map<string, number>();
  const authors = new Set<string>();
  const series = new Set<string>();
  for (const b of mine) {
    for (const g of b.genres) genres.set(genreKey(g), (genres.get(genreKey(g)) ?? 0) + 1);
    for (const a of b.authors) authors.add(a.toLowerCase());
    if (b.series) series.add(b.series.toLowerCase());
  }
  const score = (b: BookCard) =>
    (b.series && series.has(b.series.toLowerCase()) ? 5 : 0) +
    (b.authors.some((a) => authors.has(a.toLowerCase())) ? 3 : 0) +
    b.genres.reduce((n, g) => n + (genres.get(genreKey(g)) ?? 0), 0);
  const isNext = nextVolumes(all);
  // a volume that is open or kept in one format is not suggested in the other
  const have = new Set(mine.map((b) => `${b.series?.toLowerCase()}:${volumeOf(b)}`));
  return all
    .filter((b) => isNext(b) && !(volumeOf(b) !== null && have.has(`${b.series!.toLowerCase()}:${volumeOf(b)}`)))
    .filter((b) => b.kind === kind && !b.in_library && !(b.progress && (b.progress.fraction > 0 || b.progress.completed)))
    .map((b) => ({ b, score: score(b) }))
    .sort((a, b) => b.score - a.score || b.b.added_at.localeCompare(a.b.added_at) || a.b.id - b.b.id)
    .slice(0, limit)
    .map((x) => x.b);
}
