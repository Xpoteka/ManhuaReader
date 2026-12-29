/**
 * Home in one small answer (1.46.0): what the reader has open, the numbers in its line, the picks, and the
 * cards its rows can show. Before, the app loaded the whole library (4 MB with 5,500 series) and picked itself;
 * an app with an older server still does (home/services/loadHome.ts).
 *
 * The rows themselves are put together in the app (home.ts there), so both ways show the same: this sends, for
 * each row, a few more candidates than it shows, by the same order the row has.
 */
import type { User } from '../auth.ts';
import { bookCard, bookProgressMap, bookShelf } from '../bookroutes.ts';
import type { Books } from '../books.ts';
import type { Db } from '../db.ts';
import { int, revalidate, type Router } from '../http.ts';
import { requestLanguage } from '../i18n.ts';
import type { Library } from '../library.ts';
import type { Metadata } from '../metadata.ts';
import { card, progressMap, shelfIds, shelfStatuses } from '../reading.ts';
import { readersDay, type forYouRoutes } from './foryou.ts';
import { seriesAccess } from './shared.ts';

export type HomeDeps = {
  db: Db;
  library: Library;
  books: Books;
  metadata: Metadata;
  hides: (u: User) => boolean;
  picks: ReturnType<typeof forYouRoutes>['picks'];
};

/** Candidates for a row: a row shows at most 20 (40 before 1.50.0), and what one row shows the next leaves out. */
const POOL = 80;
const CONTINUE = 12;
const CONTINUE_BOOKS = 20;
const PICKS = 60;

const time = (v: string | null | undefined) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
};

/** The `n` of `list` with the highest `key`; what has none is left out. */
function top<T>(list: T[], n: number, key: (x: T) => number | null, second: (x: T) => number = () => 0): T[] {
  return list
    .map((x) => ({ x, k: key(x) }))
    .filter((e): e is { x: T; k: number } => e.k !== null)
    .sort((a, b) => b.k - a.k || second(b.x) - second(a.x))
    .slice(0, n)
    .map((e) => e.x);
}

export function homeRoutes(router: Router, deps: HomeDeps): void {
  const { db, library, books, metadata, hides, picks } = deps;
  const { visibleSeries } = seriesAccess(library, hides);

  router.get('/api/home', 'user', (ctx) => {
    const user = ctx.user;
    const tz = int(ctx.url.searchParams.get('tz'), 'tz', { min: -840, max: 840, fallback: 0 });
    const today = readersDay(ctx.url);
    const progress = progressMap(db, user.id);
    const shelf = shelfIds(db, user.id);
    const statuses = shelfStatuses(db, user.id);
    const all = visibleSeries(user)
      .filter((s) => s.chapter_list.length)
      .map((s) => card(s, progress, shelf, statuses));
    const byId = new Map(all.map((c) => [c.id, c]));
    const hide = hides(user);
    const bookProgress = bookProgressMap(db, user.id);
    const bookIds = bookShelf(db, user.id);
    const allBooks = books
      .all()
      .filter((b) => !(hide && b.adult))
      .map((b) => bookCard(b, bookProgress, bookIds));
    const bookById = new Map(allBooks.map((b) => [b.id, b]));

    const cont = all
      .filter((c) => c.last_read_at && c.next)
      .sort((a, b) => b.last_read_at!.localeCompare(a.last_read_at!))
      .slice(0, CONTINUE);
    const bookCont = allBooks
      .filter((b) => b.progress && !b.progress.completed)
      .sort((a, b) => b.progress!.updated_at.localeCompare(a.progress!.updated_at))
      .slice(0, CONTINUE_BOOKS);
    const mine = all.filter((c) => c.in_library);
    // chapters that arrived today, by the reader's own day, for what is on their shelf
    const startOfDay = Date.parse(`${today}T00:00:00Z`) - tz * 60_000;
    const newToday = shelf.size
      ? library.updates(100, mine.map((c) => c.id)).filter((u) => (time(u.downloaded_at) ?? 0) >= startOfDay).length
      : 0;

    const picked = picks(user, today, PICKS, requestLanguage(ctx.req));
    const arrived = (c: (typeof all)[number]) => time(c.updated_at ?? c.added_at);
    const pool = new Set([
      ...top(all, POOL, (c) => time(c.released_at), (c) => arrived(c) ?? 0),
      // by when the title was added; apps before 1.50.0 go by the newest chapter
      ...top(all, POOL, (c) => time(c.added_at)),
      ...top(all, POOL, arrived),
      ...top(all.filter((c) => !c.in_library && c.read === 0 && c.chapters < 10), PICKS, (c) => -c.chapters),
      ...top(mine.filter((c) => c.unread === 0), PICKS, (c) => time(c.last_read_at) ?? 0),
      ...picked.series.flatMap((p) => byId.get(p.id) ?? []),
    ]);
    const bookPool = new Set([
      ...top(allBooks, POOL, (b) => time(b.released_at), (b) => time(b.added_at) ?? 0),
      ...top(allBooks, POOL, (b) => time(b.added_at)),
      ...[...picked.ebooks, ...picked.audiobooks].flatMap((p) => bookById.get(p.id) ?? []),
    ]);

    const first = cont[0];
    const firstBook = bookCont[0];
    const hero = first && (!firstBook || first.last_read_at! >= firstBook.progress!.updated_at) ? first.id : null;
    revalidate(ctx.res);
    return {
      total: all.length,
      on_shelf: mine.length,
      waiting: mine.reduce((n, c) => n + c.unread, 0),
      new_today: newToday,
      books_kept: allBooks.some((b) => b.in_library),
      cont,
      book_cont: bookCont,
      // A to Z, as the whole list is
      series: all.filter((c) => pool.has(c)),
      books: allBooks.filter((b) => bookPool.has(b)),
      picks: picked,
      /** The artwork of what is on the Bookmark, so it is not asked for apart. */
      banner: hero === null ? null : { series_id: hero, path: metadata.bannerPath(hero) },
    };
  });
}
