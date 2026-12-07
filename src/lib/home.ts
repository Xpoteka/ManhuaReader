/** Home's line and its rows of picks. Pure functions, unit tested. */
import type { BookCard, BookKind, SeriesCard, Update } from './api';

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Discover: series on the server that are not on the shelf, closest first to the genres of what the reader
 * keeps (a genre counts as often as it appears on the shelf). Ties keep the server's A to Z order.
 */
export function discover(server: SeriesCard[], shelf: SeriesCard[], limit = 20): SeriesCard[] {
  const weight = new Map<string, number>();
  for (const s of shelf) for (const g of s.genres) weight.set(g, (weight.get(g) ?? 0) + 1);
  const mine = new Set(shelf.map((s) => s.id));
  return server
    .filter((s) => !mine.has(s.id) && !s.in_library && s.chapters > 0)
    .map((s, i) => ({ s, i, score: s.genres.reduce((n, g) => n + (weight.get(g) ?? 0), 0) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.s);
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
  if (newToday) parts.push(`${newToday} new ${newToday === 1 ? 'chapter' : 'chapters'} today`);
  if (waiting) parts.push(`${waiting} waiting on your shelf`);
  if (!parts.length) return 'Everything on your shelf is read';
  return parts.join(', ');
}

/** One update per series, newest first: the newest chapter of each. */
export function seriesOf(ups: Update[]): Update[] {
  const seen = new Set<number>();
  return ups.filter((u) => (seen.has(u.series_id) ? false : (seen.add(u.series_id), true)));
}

/**
 * New on your server: series not on the shelf, in the order their newest chapter arrived; series with
 * chapters but no recent download follow, A to Z.
 */
export function newSeriesOf(all: SeriesCard[], updates: Update[], limit = 20): SeriesCard[] {
  const byId = new Map(all.map((s) => [s.id, s]));
  const recent = seriesOf(updates)
    .map((u) => byId.get(u.series_id))
    .filter((s): s is SeriesCard => !!s && !s.in_library);
  const seen = new Set(recent.map((s) => s.id));
  const rest = all.filter((s) => !s.in_library && s.chapters > 0 && !seen.has(s.id));
  return [...recent, ...rest].slice(0, limit);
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
  return out.map((x, i) => ({ x, i })).sort((a, b) => b.x.at.localeCompare(a.x.at) || a.i - b.i).map(({ x }) => x);
}

/** Pairs for the columns of two beside the Bookmark: [[a, b], [c, d], [e]]. */
export function pairs<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

/** Something new: a chapter (the newest of its series) or a book that arrived. */
export type NewItem = { kind: 'chapter'; u: Update; at: string } | { kind: 'book'; b: BookCard; at: string };

/**
 * Just released: the newest chapter of each series and the books that arrived, newer days first. Within a day
 * they are mixed, two chapters to a book, so a day when many books arrived at once doesn't push the chapters
 * out (and the other way round).
 */
export function releasedMix(updates: Update[], books: BookCard[], limit = 40): NewItem[] {
  const days = new Map<string, { chapters: NewItem[]; books: NewItem[] }>();
  const day = (at: string) => {
    const k = at.slice(0, 10);
    if (!days.has(k)) days.set(k, { chapters: [], books: [] });
    return days.get(k)!;
  };
  for (const u of seriesOf(updates)) day(u.downloaded_at ?? '').chapters.push({ kind: 'chapter', u, at: u.downloaded_at ?? '' });
  for (const b of books) day(b.added_at).books.push({ kind: 'book', b, at: b.added_at });
  const newest = (a: NewItem, b: NewItem) => b.at.localeCompare(a.at);
  const out: NewItem[] = [];
  for (const k of [...days.keys()].sort().reverse()) {
    const d = days.get(k)!;
    const c = d.chapters.sort(newest);
    const bk = d.books.sort(newest);
    let i = 0;
    let j = 0;
    while (i < c.length || j < bk.length) {
      for (let n = 0; n < 2 && i < c.length; n++) out.push(c[i++]);
      if (j < bk.length) out.push(bk[j++]);
    }
  }
  return out.slice(0, limit);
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
    for (const g of b.genres) genres.set(g.toLowerCase(), (genres.get(g.toLowerCase()) ?? 0) + 1);
    for (const a of b.authors) authors.add(a.toLowerCase());
    if (b.series) series.add(b.series.toLowerCase());
  }
  const score = (b: BookCard) =>
    (b.series && series.has(b.series.toLowerCase()) ? 5 : 0) +
    (b.authors.some((a) => authors.has(a.toLowerCase())) ? 3 : 0) +
    b.genres.reduce((n, g) => n + (genres.get(g.toLowerCase()) ?? 0), 0);
  return all
    .filter((b) => b.kind === kind && !b.in_library && !(b.progress && (b.progress.fraction > 0 || b.progress.completed)))
    .map((b) => ({ b, score: score(b) }))
    .sort((a, b) => b.score - a.score || b.b.added_at.localeCompare(a.b.added_at) || a.b.id - b.b.id)
    .slice(0, limit)
    .map((x) => x.b);
}
