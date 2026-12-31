/** A series' page: its details and chapters, its cover (and smaller copies), its pictures and what ManhuaScraper says about it. */
import { join } from 'node:path';

import type { User } from '../auth.ts';
import { bookCard, bookProgressMap, bookShelf } from '../bookroutes.ts';
import type { Db } from '../db.ts';
import type { Editions } from '../editions.ts';
import { HANDLED, HttpError, int, openFile, type Router, sendOpenFile } from '../http.ts';
import { msg, requestLanguage } from '../i18n.ts';
import { imageType } from '../images.ts';
import type { Library } from '../library.ts';
import type { ListSync } from '../listsync.ts';
import type { Metadata } from '../metadata.ts';
import type { People } from '../people.ts';
import { brief, card, progressMap, shelfIds, shelfStatuses } from '../reading.ts';
import type { Scraper } from '../scraper.ts';
import { COVER_QUALITY, COVER_WIDTH, type Shrinker } from '../shrink.ts';
import { keptSender, sendBytes, sendFile, seriesAccess, sizeOf } from './shared.ts';

export type SeriesDeps = {
  db: Db;
  editions: Editions;
  library: Library;
  metadata: Metadata;
  people: People;
  lists: ListSync;
  scraper: Scraper;
  shrinker: Shrinker;
  hides: (u: User) => boolean;
  /** A cover, named so that the name changes when the cover does, and read asynchronously only when a copy is made. */
  coverSource: (id: number) => Promise<{ key: string; type: string; read: () => Promise<Buffer | null> } | null>;
  /** Metadata is looked up in the background (AppOptions.metadataBackground). */
  metadataBackground?: boolean;
};

export function seriesRoutes(router: Router, deps: SeriesDeps): void {
  const { db, editions, library, metadata, people, lists, scraper, shrinker, hides, coverSource } = deps;
  const { seriesOr404, seesSeries } = seriesAccess(library, hides);
  const sendKept = keptSender(metadata.art);

  router.get('/api/series/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const s = seriesOr404(ctx.user, id);
    metadata.want(id);
    // somebody is looking at this series: its pictures and the pages of its people are made ready (1.13.0)
    if (deps.metadataBackground) {
      metadata.keepPictures(id);
      people.prefetch(id);
    }
    const hide = hides(ctx.user);
    const progress = progressMap(db, ctx.user.id, [id]);
    const shelf = shelfIds(db, ctx.user.id);
    const d = metadata.detail(id, requestLanguage(ctx.req));
    const adultIds = new Set(
      library
        .allSeries()
        .filter((x) => x.adult)
        .map((x) => x.id),
    );
    const books = editions.booksOf(id).filter((b) => !(hide && b.adult));
    return {
      ...d,
      ...card(s, progress, shelf, shelfStatuses(db, ctx.user.id)),
      credits: people.forSeries(id, seesSeries(ctx.user)),
      // the ebooks and audiobooks of the same title (1.50.0)
      books: books.length ? books.map((b) => bookCard(b, bookProgressMap(db, ctx.user.id), bookShelf(db, ctx.user.id))) : [],
      total_chapters: Math.max(s.chapter_list.length, s.latest_chapter ? Math.floor(s.latest_chapter) : 0),
      my_rating: lists.rating(ctx.user.id, id),
      tags: d.tags.filter((t) => !(hide && t.adult)).map(({ adult: _a, ...t }) => t),
      relations: d.relations.filter((r) => !(hide && (r.adult || (r.series_id !== null && adultIds.has(r.series_id))))).map(({ adult: _a, ...r }) => r),
      chapter_list: s.chapter_list.map((c) => ({ ...brief(c, progress)!, pages: c.pages, published_at: c.published_at, ...(c.aside ? { aside: true } : {}) })),
    };
  });

  router.get('/api/series/:id/cover', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const cache = 'private, max-age=3600';
    // a smaller copy (1.25.0): `?size=s|m|l`, 100, 230 or 480 pixels wide
    const size = ctx.url.searchParams.get('size');
    if (size === 's' || size === 'm' || size === 'l') {
      const src = await coverSource(id);
      if (!src) throw new HttpError(404, msg('No cover yet'));
      const got = await shrinker.get(src.key, src.type, { width: COVER_WIDTH[size], quality: COVER_QUALITY, cover: true }, src.read, 'cover');
      if (got !== 'original') {
        const sent = await sendFile(ctx, got.path, got.type, cache, `"c${id}-${size}-${got.key}"`);
        if (sent) return sent;
      }
    }
    const f = library.seriesFiles(id);
    if (f?.cover) {
      const file = await openFile(join(f.path, f.cover));
      if (!file) throw new HttpError(404, msg('No cover yet'));
      const etag = `"c${id}-${file.size}-${Math.floor(file.mtimeMs)}"`;
      if (ctx.req.headers['if-none-match'] === etag) {
        await file.handle.close();
        return sendBytes(ctx, Buffer.alloc(0), imageType(f.cover), cache, etag);
      }
      sendOpenFile(ctx.res, file, 200, { 'Content-Type': imageType(f.cover), 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag });
      return HANDLED;
    }
    const c = await library.coverAsync(id);
    if (!c) throw new HttpError(404, msg('No cover yet'));
    return sendBytes(ctx, c.data, imageType(c.name), cache);
  });

  router.get('/api/series/:id/art/:name', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!/^(banner|poster|(character|staff|relation)-\d{1,3})$/.test(ctx.params.name)) throw new HttpError(404, msg('No such picture'));
    seriesOr404(ctx.user, id);
    const img = await metadata.image(id, ctx.params.name, sizeOf(ctx));
    if (!img) throw new HttpError(404, msg('No such picture'));
    return sendKept(ctx, img);
  });

  /** What ManhuaScraper says about this series: still downloading, missing chapters, next release. Null when not connected. */
  router.get('/api/series/:id/scraper', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const sid = library.seriesFiles(id)?.sidecar?.scraper?.series_id;
    if (!scraper.configured || typeof sid !== 'number') return { connected: scraper.configured, series: null };
    try {
      return { connected: true, series: await scraper.series(sid) };
    } catch {
      return { connected: true, series: null, error: "ManhuaScraper didn't answer" };
    }
  });
}
