/** For you (1.23.0): Discover's picks for each reader, from what they read, saved, rated and opened (foryou.ts). */
import type { User } from '../auth.ts';
import type { Books } from '../books.ts';
import { type Db, nowIso, tx } from '../db.ts';
import { forYou, genreTrait, type Item, MOODS, readerTaste, type Signal, type Touch, type Trait } from '../foryou.ts';
import { HttpError, int, readJson, type Router } from '../http.ts';
import { requestLanguage, sayIn } from '../i18n.ts';
import type { Library } from '../library.ts';
import type { Metadata } from '../metadata.ts';
import type { People } from '../people.ts';
import { seriesAccess } from './shared.ts';

export type ForYouDeps = {
  db: Db;
  library: Library;
  books: Books;
  metadata: Metadata;
  people: People;
  hides: (u: User) => boolean;
};

/** The reader's own day (`today=2026-12-11`), else the server's. */
export function readersDay(url: URL): string {
  const raw = url.searchParams.get('today') ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : new Date().toISOString().slice(0, 10);
}

export function forYouRoutes(router: Router, deps: ForYouDeps) {
  const { db, library, books, metadata, people, hides } = deps;
  const { visibleSeries } = seriesAccess(library, hides);

  // ------------------------------------------------------------------ For you: Discover picked for each reader (1.23.0)

  /** Moods that may be guessed for this reader: Spicy only for those who see 18+. */
  const moodsFor = (u: User) => MOODS.filter((m) => !m.adult || !hides(u));

  /** The series and books this reader may see, as For you's items (their traits: genres, tags, staff, authors ...). */
  function forYouItems(u: User): Item[] {
    const hide = hides(u);
    const out: Item[] = [];
    for (const s of visibleSeries(u)) {
      if (!s.chapter_list.length) continue;
      const d = metadata.summary(s.id);
      const traits: Trait[] = [];
      for (const [key, g] of new Map(s.genres.map((g) => g.trim()).filter(Boolean).map((g) => [genreTrait(g), g]))) traits.push({ key, label: g, w: 1, kind: 'genre' });
      for (const t of d?.tags ?? []) {
        if (t.spoiler || (hide && t.adult) || (t.rank !== null && t.rank < 40)) continue;
        if (traits.some((x) => x.key === genreTrait(t.name))) continue;
        traits.push({ key: genreTrait(t.name), label: t.name, w: 0.7, kind: 'tag' });
      }
      for (const pid of people.idsForSeries(s.id)) {
        const p = people.row(pid);
        if (p) traits.push({ key: `p:${pid}`, label: p.name, w: p.kind === 'company' ? 0.4 : 1.5, kind: p.kind === 'company' ? 'company' : 'person' });
      }
      if (s.type) traits.push({ key: `t:${s.type.toLowerCase()}`, label: s.type, w: 0.3, kind: 'type' });
      const year = Number((d?.start_date ?? s.year ?? '').slice(0, 4));
      out.push({
        domain: 'series',
        id: s.id,
        title: s.title,
        traits,
        year: year > 1900 ? year : null,
        added_at: s.added_at,
        popularity: d?.popularity ?? null,
      });
    }
    for (const b of books.all()) {
      if (hide && b.adult) continue;
      const traits: Trait[] = [];
      for (const [key, g] of new Map(b.genres.map((g) => g.trim()).filter(Boolean).map((g) => [genreTrait(g), g]))) traits.push({ key, label: g, w: 1, kind: 'genre' });
      for (const a of new Set(b.authors)) traits.push({ key: `a:${a.toLowerCase()}`, label: a, w: 1.5, kind: 'author' });
      if (b.series) traits.push({ key: `s:${b.series.toLowerCase()}`, label: b.series, w: 2, kind: 'series' });
      const year = Number((b.published ?? b.year ?? '').slice(0, 4));
      out.push({
        domain: 'book',
        id: b.id,
        title: b.title,
        traits,
        year: year > 1900 ? year : null,
        added_at: b.added_at,
        popularity: null,
        kind: b.kind,
        series: b.series,
        series_index: b.series_index,
      });
    }
    return out;
  }

  /** What this reader did with series and books: read, saved, rated, dropped, opened. */
  function forYouTouches(u: User): { touches: Touch[]; signals: Signal[] } {
    const touches = new Map<string, Touch>();
    const touch = (domain: 'series' | 'book', id: number) => {
      const k = `${domain}:${id}`;
      let t = touches.get(k);
      if (!t) touches.set(k, (t = { domain, id, read: 0, last_at: null, finished: false, rating: null, saved: false, dropped: false, opens: 0 }));
      return t;
    };
    const rows = db.prepare('SELECT series_id, SUM(completed) AS read, MAX(updated_at) AS at FROM progress WHERE user_id = ? GROUP BY series_id').all(u.id) as {
      series_id: number;
      read: number;
      at: string;
    }[];
    for (const r of rows) {
      const t = touch('series', r.series_id);
      t.read = Number(r.read) || 0;
      t.last_at = r.at;
    }
    for (const r of db.prepare('SELECT series_id, status FROM shelf WHERE user_id = ?').all(u.id) as { series_id: number; status: string | null }[]) {
      const t = touch('series', r.series_id);
      t.saved = true;
      t.dropped = r.status === 'dropped';
      t.finished = r.status === 'completed';
    }
    for (const r of db.prepare('SELECT series_id, score FROM ratings WHERE user_id = ?').all(u.id) as { series_id: number; score: number }[])
      touch('series', r.series_id).rating = r.score;
    for (const r of db.prepare('SELECT book_id, fraction, completed, updated_at FROM book_progress WHERE user_id = ?').all(u.id) as {
      book_id: number;
      fraction: number;
      completed: number;
      updated_at: string;
    }[]) {
      const t = touch('book', r.book_id);
      // a book read through counts like a few chapters
      t.read = (r.completed ? 1 : Math.max(0, Math.min(1, r.fraction))) * 6;
      t.finished = !!r.completed;
      t.last_at = r.updated_at;
    }
    for (const r of db.prepare('SELECT book_id FROM book_shelf WHERE user_id = ?').all(u.id) as { book_id: number }[]) touch('book', r.book_id).saved = true;
    const signals: Signal[] = [];
    for (const r of db.prepare('SELECT item, item_id, shown_days, opens, opened_at FROM discover_signals WHERE user_id = ?').all(u.id) as {
      item: 'series' | 'book';
      item_id: number;
      shown_days: number;
      opens: number;
      opened_at: string | null;
    }[]) {
      signals.push({ domain: r.item, id: r.item_id, shown_days: r.shown_days, opens: r.opens, opened_at: r.opened_at });
      if (r.opens) touch(r.item, r.item_id).opens = r.opens;
    }
    return { touches: [...touches.values()], signals };
  }

  /**
   * Discover's picks for this reader: series, ebooks and audiobooks, each with why. `today` is the reader's own
   * day (YYYY-MM-DD), for the time of year; `limit` how many of each (Home asks for 20, a row's page for more).
   */
  const picks = (user: User, today: string, limit: number, lang: ReturnType<typeof requestLanguage>) => {
    const { touches, signals } = forYouTouches(user);
    return forYou({ items: forYouItems(user), touches, signals, moods: moodsFor(user), today, limit, say: sayIn(lang) });
  };
  router.get('/api/for-you', 'user', (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 1000, fallback: 20 });
    return picks(ctx.user, readersDay(ctx.url), limit, requestLanguage(ctx.req));
  });

  /**
   * Your taste (1.44.0): what the picks above go by for this reader, and which of their series and books say so.
   * Their own only (admins too), and nothing 18+ for those who hide it.
   */
  router.get('/api/taste', 'user', (ctx) => {
    const visible = new Set(visibleSeries(ctx.user).map((s) => s.id));
    const taste = readerTaste({
      items: forYouItems(ctx.user),
      touches: forYouTouches(ctx.user).touches,
      moods: moodsFor(ctx.user),
      today: readersDay(ctx.url),
      say: sayIn(requestLanguage(ctx.req)),
    });
    const withCover = (t: (typeof taste.likes)[number]) => ({
      ...t,
      from: t.from.map((f) => {
        const book = f.domain === 'book' ? books.byId(f.id) : null;
        return { ...f, kind: book?.kind ?? null, cover: book ? book.cover : `/api/series/${f.id}/cover` };
      }),
    });
    return {
      ...taste,
      likes: taste.likes.map(withCover),
      against: taste.against.map(withCover),
      // people behind series have a page and a picture; a book's author is only a name
      people: taste.people.map(({ key, ...p }) => ({
        ...p,
        person: key.startsWith('p:') ? people.briefOf(Number(key.slice(2)), (id) => visible.has(id)) : null,
      })),
    };
  });

  /**
   * What the reader did, as the apps see it without asking anything: `shown` (a Discover pick was on screen;
   * counted once a day) and `open` (a series' or book's page was opened). Up to 100 at once; unknown ids and
   * 18+ ones for a reader who hides 18+ are let go.
   */
  router.post('/api/for-you/events', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    const events = Array.isArray(body.events) ? (body.events as unknown[]).slice(0, 100) : null;
    if (!events) throw new HttpError(400, 'events is a list');
    const day = new Date().toISOString().slice(0, 10);
    const now = nowIso();
    const ensure = db.prepare('INSERT OR IGNORE INTO discover_signals (user_id, item, item_id) VALUES (?, ?, ?)');
    const shown = db.prepare(
      'UPDATE discover_signals SET shown_days = shown_days + 1, shown_on = ? WHERE user_id = ? AND item = ? AND item_id = ? AND (shown_on IS NULL OR shown_on <> ?)',
    );
    const opened = db.prepare('UPDATE discover_signals SET opens = opens + 1, opened_at = ? WHERE user_id = ? AND item = ? AND item_id = ?');
    let n = 0;
    tx(db, () => {
      for (const e of events) {
        if (!e || typeof e !== 'object') continue;
        const { type, item, id } = e as { type?: unknown; item?: unknown; id?: unknown };
        if ((item !== 'series' && item !== 'book') || !Number.isInteger(id)) continue;
        const known = item === 'series' ? library.seriesById(id as number) : books.byId(id as number);
        if (!known || (known.adult && hides(ctx.user)) || (type !== 'shown' && type !== 'open')) continue;
        ensure.run(ctx.user.id, item, id as number);
        if (type === 'shown') shown.run(day, ctx.user.id, item, id as number, day);
        else if (type === 'open') opened.run(now, ctx.user.id, item, id as number);
        n++;
      }
    });
    return { recorded: n };
  });

  /** Home's answer has the picks in it (home.ts). */
  return { picks };
}
