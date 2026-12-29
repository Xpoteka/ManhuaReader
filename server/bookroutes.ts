/**
 * The books API (1.6.0): ebooks and audiobooks from book libraries, each account's place in them and
 * its shelf, files streamed with Range (audio seeks), and Chaptarr's upcoming books when connected.
 */
import { type Editions, norm, titleForms } from './editions.ts';
import type { Library } from './library.ts';
import { card, progressMap, shelfIds, shelfStatuses } from './reading.ts';
import { seriesAccess } from './routes/shared.ts';
import type { ServerResponse } from 'node:http';

import type { User } from './auth.ts';
import { type Book, type BookKind, Books } from './books.ts';
import { alignText, readEpubText, type TextSection } from './booktext.ts';
import type { Chaptarr } from './chaptarr.ts';
import { type Db, nowIso } from './db.ts';
import { ebookType } from './ebook.ts';
import type { AudioTranscoder } from './audiotranscode.ts';
import { bool, type Ctx, HANDLED, HttpError, int, openFile, readJson, revalidate, type Router, sendOpenFile } from './http.ts';
import { imageType } from './images.ts';
import { audioType, readBytes } from './media.ts';
import { readEntry, withZip } from './zip.ts';
import { msg } from './i18n.ts';

export type BookProgress = { position: unknown; fraction: number; completed: boolean; updated_at: string };

type ProgressRow = { book_id: number; position: string | null; fraction: number; completed: number; updated_at: string };

export function bookProgressMap(db: Db, userId: number): Map<number, BookProgress> {
  const rows = db.prepare('SELECT book_id, position, fraction, completed, updated_at FROM book_progress WHERE user_id = ?').all(userId) as ProgressRow[];
  return new Map(
    rows.map((r) => {
      let position: unknown = null;
      try {
        position = r.position ? JSON.parse(r.position) : null;
      } catch {
        position = null;
      }
      return [r.book_id, { position, fraction: r.fraction, completed: !!r.completed, updated_at: r.updated_at }];
    }),
  );
}

export function bookShelf(db: Db, userId: number): Set<number> {
  return new Set((db.prepare('SELECT book_id FROM book_shelf WHERE user_id = ?').all(userId) as { book_id: number }[]).map((r) => r.book_id));
}

/** A book on a list: no description, files or chapters. */
export function bookCard(b: Book, progress: Map<number, BookProgress>, shelf: Set<number>) {
  const p = progress.get(b.id);
  return {
    id: b.id,
    kind: b.kind,
    title: b.title,
    authors: b.authors,
    narrators: b.narrators,
    series: b.series,
    series_index: b.series_index,
    year: b.year,
    genres: b.genres,
    adult: b.adult,
    cover: b.cover,
    duration: b.duration,
    pages: b.pages,
    format: b.format,
    added_at: b.added_at,
    /** When the book came out, as exactly as known: "2019-05-07", else its year (1.14.0). */
    released_at: b.published ?? b.year,
    progress: p ? { fraction: p.fraction, completed: p.completed, updated_at: p.updated_at } : null,
    in_library: shelf.has(b.id),
  };
}

/** The same book in two forms (an ebook and its audiobook): a title in common, and an author when both name one. */
export function sameBook(a: Book, b: Book): boolean {
  const forms = titleForms(a);
  if (![...titleForms(b)].some((t) => forms.has(t))) return false;
  const authors = new Set(a.authors.map(norm));
  return !authors.size || !b.authors.length || b.authors.some((x) => authors.has(norm(x)));
}

export type BookText = {
  /** The ebook the text is from (null: the library has none of this audiobook). */
  ebook: { id: number; title: string } | null;
  sections: TextSection[];
};

/**
 * Sends a file with Range support (audio and big ebooks), or the whole of it. The size is the open
 * file's own: a file changed or taken away since the library was read is still answered correctly.
 */
export async function sendFile(ctx: Ctx, path: string, type: string, opts: { download?: string; cache?: string } = {}): Promise<typeof HANDLED> {
  const res: ServerResponse = ctx.res;
  const file = await openFile(path);
  if (!file) throw new HttpError(404, msg('Book not found'));
  const size = file.size;
  const headers: Record<string, string | number> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': opts.cache ?? 'private, max-age=3600',
  };
  if (opts.download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(opts.download)}`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(ctx.req.headers.range ?? '').trim());
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      await file.handle.close();
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return HANDLED;
    }
    start = Math.max(0, start);
    sendOpenFile(res, file, 206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 }, { start, end });
    return HANDLED;
  }
  sendOpenFile(res, file, 200, { ...headers, 'Content-Length': size });
  return HANDLED;
}

export function bookRoutes(
  router: Router,
  deps: { db: Db; books: Books; library: Library; editions: Editions; chaptarr: Chaptarr; hides: (u: User) => boolean; audio?: AudioTranscoder },
) {
  const { db, books, library, editions, chaptarr, hides, audio } = deps;
  const { seesSeries } = seriesAccess(library, hides);

  const visible = (u: User) => (hides(u) ? books.all().filter((b) => !b.adult) : books.all());

  function bookOr404(u: User, id: number): Book {
    const b = books.byId(id);
    if (!b || (b.adult && hides(u))) throw new HttpError(404, msg('Book not found'));
    return b;
  }

  function seriesCards(u: User, ids: number[]) {
    const [progress, shelf, statuses] = [progressMap(db, u.id, ids), shelfIds(db, u.id), shelfStatuses(db, u.id)];
    return ids.map((id) => card(library.seriesById(id)!, progress, shelf, statuses));
  }

  const kindParam = (ctx: Ctx): BookKind | null => {
    const k = ctx.url.searchParams.get('kind');
    if (!k) return null;
    if (k !== 'ebook' && k !== 'audiobook') throw new HttpError(400, 'kind is ebook or audiobook');
    return k;
  };

  router.get('/api/books', 'user', (ctx) => {
    const kind = kindParam(ctx);
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const progress = bookProgressMap(db, ctx.user.id);
    const shelf = bookShelf(db, ctx.user.id);
    return visible(ctx.user)
      .filter((b) => (!kind || b.kind === kind) && (scope === 'server' || shelf.has(b.id)))
      .map((b) => bookCard(b, progress, shelf));
  });

  /** Books in progress, the last touched first. */
  router.get('/api/books/continue', 'user', (ctx) => {
    const kind = kindParam(ctx);
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 100, fallback: 20 });
    const progress = bookProgressMap(db, ctx.user.id);
    const shelf = bookShelf(db, ctx.user.id);
    return visible(ctx.user)
      .filter((b) => (!kind || b.kind === kind) && progress.get(b.id) && !progress.get(b.id)!.completed)
      .sort((a, b) => progress.get(b.id)!.updated_at.localeCompare(progress.get(a.id)!.updated_at))
      .slice(0, limit)
      .map((b) => bookCard(b, progress, shelf));
  });

  /** Books added last, newest first. */
  router.get('/api/books/recent', 'user', (ctx) => {
    const kind = kindParam(ctx);
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 100, fallback: 20 });
    const progress = bookProgressMap(db, ctx.user.id);
    const shelf = bookShelf(db, ctx.user.id);
    return [...visible(ctx.user)]
      .filter((b) => !kind || b.kind === kind)
      .sort((a, b) => b.added_at.localeCompare(a.added_at) || b.id - a.id)
      .slice(0, limit)
      .map((b) => bookCard(b, progress, shelf));
  });

  /** Books that arrived, a day at a time (the agenda's past), like /api/releases for manhua. */
  router.get('/api/books/arrived', 'user', (ctx) => {
    const q = ctx.url.searchParams;
    const tz = int(q.get('tz'), 'tz', { min: -840, max: 840, fallback: 0 });
    const before = q.get('before') ?? new Date(Date.now() + tz * 60_000 + 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) throw new HttpError(400, 'before is a date like 2026-12-06');
    const after = q.get('after') ?? '0000-01-01';
    const day = (iso: string) => new Date(Date.parse(iso) + tz * 60_000).toISOString().slice(0, 10);
    const progress = bookProgressMap(db, ctx.user.id);
    const shelf = bookShelf(db, ctx.user.id);
    const out = new Map<string, ReturnType<typeof bookCard>[]>();
    for (const b of visible(ctx.user)) {
      const d = day(b.added_at);
      if (d >= before || d < after) continue;
      out.set(d, [...(out.get(d) ?? []), bookCard(b, progress, shelf)]);
    }
    revalidate(ctx.res);
    return [...out.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([d, items]) => ({ day: d, items: items.sort((x, y) => y.added_at.localeCompare(x.added_at)) }));
  });

  router.get('/api/books/upcoming', 'user', async (ctx) => {
    if (!chaptarr.configured) return { connected: false, items: [] };
    const today = new Date();
    const start = ctx.url.searchParams.get('start') ?? today.toISOString().slice(0, 10);
    const end = ctx.url.searchParams.get('end') ?? new Date(today.getTime() + 120 * 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new HttpError(400, 'start and end are dates (YYYY-MM-DD)');
    const fresh = ctx.url.searchParams.get('fresh') === '1';
    try {
      const hide = hides(ctx.user);
      // `mine` (1.50.0): of an author or a series the reader has a book of in their library
      const shelf = bookShelf(db, ctx.user.id);
      const kept = visible(ctx.user).filter((b) => shelf.has(b.id));
      const authors = new Set(kept.flatMap((b) => b.authors.map(norm)));
      const series = new Set(kept.flatMap((b) => (b.series ? [norm(b.series)] : [])));
      const items = (await chaptarr.upcoming(start, end, fresh))
        .filter((b) => !(hide && b.adult))
        .map((b) => ({ ...b, mine: (!!b.author && authors.has(norm(b.author))) || (!!b.series && series.has(norm(b.series))) }));
      revalidate(ctx.res);
      return { connected: true, items };
    } catch (e) {
      return { connected: true, items: [], error: (e as Error).message };
    }
  });

  router.get('/api/chaptarr/covers/:id', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id', { min: 1 });
    // 18+ as on the calendar: a reader who doesn't see 18+ only gets covers of books shown to them there
    if (hides(ctx.user) && chaptarr.upcomingAdult(id) !== false) throw new HttpError(404, msg('No cover'));
    const data = await chaptarr.upcomingCover(id);
    if (!data) throw new HttpError(404, msg('No cover'));
    ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length, 'Cache-Control': 'private, max-age=86400' });
    ctx.res.end(ctx.req.method === 'HEAD' ? undefined : data);
    return HANDLED;
  });

  router.get('/api/books/:id', 'user', (ctx) => {
    const b = bookOr404(ctx.user, int(ctx.params.id, 'id'));
    const progress = bookProgressMap(db, ctx.user.id);
    const shelf = bookShelf(db, ctx.user.id);
    const p = progress.get(b.id);
    // the same book in the other form (an ebook's audiobook): same title and an author in common
    const others = visible(ctx.user).filter((o) => o.id !== b.id && o.kind !== b.kind && sameBook(b, o));
    const seriesBooks = b.series
      ? visible(ctx.user)
          .filter((o) => o.id !== b.id && o.kind === b.kind && o.series && norm(o.series) === norm(b.series!))
          .sort((x, y) => (x.series_index ?? 1e9) - (y.series_index ?? 1e9) || x.title.localeCompare(y.title))
          .map((o) => bookCard(o, progress, shelf))
      : [];
    const comics = editions.comicsOf(b).filter(seesSeries(ctx.user));
    const { folder, ...rest } = b;
    return {
      ...rest,
      ...bookCard(b, progress, shelf),
      description: b.description,
      folder: ctx.user.role === 'admin' ? folder : null,
      progress: p ?? null,
      other_formats: others.map((o) => bookCard(o, progress, shelf)),
      // the comic of the same title (1.50.0)
      comics: comics.length ? seriesCards(ctx.user, comics) : [],
      series_books: seriesBooks,
    };
  });

  router.get('/api/books/:id/cover', 'media', (ctx) => {
    const id = int(ctx.params.id, 'id');
    bookOr404(ctx.user, id);
    const w = books.where(id);
    const cache = 'private, max-age=3600';
    const send = (data: Buffer, type: string) => {
      ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': cache });
      ctx.res.end(ctx.req.method === 'HEAD' ? undefined : data);
      return HANDLED;
    };
    const c = w?.cover;
    try {
      if (w && c && 'entry' in c) {
        const data = withZip(`${w.dir}/${c.file}`, (fd, entries) => {
          const e = entries.find((x) => x.name === c.entry);
          return e ? readEntry(fd, e) : null;
        });
        if (data) return send(data, imageType(c.entry));
      } else if (w && c && 'picture' in c) {
        return send(readBytes(`${w.dir}/${c.file}`, c.picture.offset, c.picture.length), c.picture.type);
      } else if (w && c) {
        const data = readBytes(`${w.dir}/${c.file}`, 0, 20 * 1024 * 1024);
        return send(data, imageType(c.file));
      }
    } catch {
      // fall back to Chaptarr's cover below
    }
    const cached = chaptarr.cachedCover(id);
    if (cached) return send(cached, 'image/jpeg');
    throw new HttpError(404, msg('No cover'));
  });

  /**
   * An audiobook's text to read along (1.16.0): the same book's EPUB from the library, each line with the
   * time it is read at (an estimate, see booktext.ts). No such ebook: `ebook` is null and there are no sections.
   */
  const texts = new Map<string, TextSection[]>();
  router.get('/api/books/:id/text', 'user', (ctx): BookText => {
    const b = bookOr404(ctx.user, int(ctx.params.id, 'id'));
    if (b.kind !== 'audiobook') throw new HttpError(400, msg('Only an audiobook has a text to read along'));
    for (const e of visible(ctx.user)) {
      if (e.kind !== 'ebook' || !sameBook(b, e)) continue;
      const w = books.where(e.id);
      const index = w?.files.findIndex((f) => f.format === 'epub') ?? -1;
      const file = index >= 0 ? books.filePath(e.id, index) : null;
      if (!w || !file) continue;
      // kept while both books' files stay the same; the last few books only
      const key = JSON.stringify([b.id, b.duration, b.chapters, e.id, w.files[index].size, w.files[index].mtime]);
      let sections = texts.get(key);
      if (!sections) {
        try {
          sections = alignText(b.chapters, b.duration ?? 0, readEpubText(file.path));
        } catch {
          sections = []; // a damaged EPUB: no text
        }
        if (texts.size >= 4) texts.delete(texts.keys().next().value!);
        texts.set(key, sections);
      }
      if (sections.length) return { ebook: { id: e.id, title: e.title }, sections };
    }
    return { ebook: null, sections: [] };
  });

  /** A file of the book: streamed with Range for players; ?download=1 to save it; ?lite=1 for 28 kbps Opus speech. */
  router.get('/api/books/:id/files/:index', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const b = bookOr404(ctx.user, id);
    const f = books.filePath(id, int(ctx.params.index, 'index', { min: 0 }));
    if (!f) throw new HttpError(404, msg('No such file'));
    const download = ctx.url.searchParams.get('download') ? f.name.split('/').pop() : undefined;
    if (b.kind === 'audiobook' && ctx.url.searchParams.get('lite') === '1' && audio && !download) {
      const litePath = await audio.getLite(f.path);
      if (litePath) return sendFile(ctx, litePath, 'audio/ogg', { cache: 'private, max-age=2592000, immutable' });
    }
    const type = b.kind === 'audiobook' ? audioType(f.name) : ebookType(f.name);
    return sendFile(ctx, f.path, type, { download });
  });

  /** Where the reader is: `position` is the app's (EPUB location, PDF page, audio time), `fraction` 0..1 of the book. */
  router.put('/api/books/:id/progress', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    bookOr404(ctx.user, id);
    const body = await readJson(ctx.req, 16_384);
    const fraction = body.fraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1)
      throw new HttpError(400, 'fraction must be a number from 0 to 1');
    const position = body.position === undefined ? null : JSON.stringify(body.position);
    if (position && position.length > 4096) throw new HttpError(400, 'position is too long');
    const old = db.prepare('SELECT completed, completed_at FROM book_progress WHERE user_id = ? AND book_id = ?').get(ctx.user.id, id) as
      { completed: number; completed_at: string | null } | undefined;
    const completed = bool(body.completed, 'completed') ?? (old ? !!old.completed : false);
    // "Continue" lists the last touched first: two saves in the same millisecond must still keep their order,
    // so each save is at least a millisecond after the reader's latest one.
    const latest = (db.prepare('SELECT MAX(updated_at) AS at FROM book_progress WHERE user_id = ?').get(ctx.user.id) as { at: string | null }).at;
    let now = nowIso();
    if (latest && now <= latest) now = new Date(Date.parse(latest) + 1).toISOString();
    const completedAt = completed ? (old?.completed ? (old.completed_at ?? now) : now) : null;
    db.prepare(
      `INSERT INTO book_progress (user_id, book_id, position, fraction, completed, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id) DO UPDATE SET position = excluded.position, fraction = excluded.fraction, completed = excluded.completed,
         updated_at = excluded.updated_at, completed_at = excluded.completed_at`,
    ).run(ctx.user.id, id, position, Math.round(fraction * 100000) / 100000, completed ? 1 : 0, now, completedAt);
    return bookProgressMap(db, ctx.user.id).get(id);
  });

  /** Start over: forgets the reader's place. */
  router.delete('/api/books/:id/progress', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    db.prepare('DELETE FROM book_progress WHERE user_id = ? AND book_id = ?').run(ctx.user.id, id);
    return { book_id: id, progress: null };
  });

  router.put('/api/books/:id/shelf', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    bookOr404(ctx.user, id);
    db.prepare('INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) VALUES (?, ?, ?)').run(ctx.user.id, id, nowIso());
    return { book_id: id, in_library: true };
  });

  router.delete('/api/books/:id/shelf', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    db.prepare('DELETE FROM book_shelf WHERE user_id = ? AND book_id = ?').run(ctx.user.id, id);
    return { book_id: id, in_library: false };
  });
}
