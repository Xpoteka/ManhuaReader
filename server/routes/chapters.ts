/** Reading: a chapter, its pages (and their smaller copies), its file, and the reader's progress. */
import type { User } from '../auth.ts';
import type { Db } from '../db.ts';
import { bool, HANDLED, HttpError, int, readJson, type Router, sendWholeFile } from '../http.ts';
import { msg } from '../i18n.ts';
import { imageType } from '../images.ts';
import type { Library } from '../library.ts';
import type { ListSync } from '../listsync.ts';
import { advanceStatus, brief, markRead, progressJson, progressMap, saveProgress } from '../reading.ts';
import { AHEAD_PAGES, PAGE_QUALITY, pageWidth, type Shrinker } from '../shrink.ts';
import { sendBytes, sendFile, seriesAccess } from './shared.ts';

export type ChapterDeps = {
  db: Db;
  library: Library;
  lists: ListSync;
  shrinker: Shrinker;
  hides: (u: User) => boolean;
};

export function chapterRoutes(router: Router, deps: ChapterDeps): void {
  const { db, library, lists, shrinker, hides } = deps;
  const { visibleSeries } = seriesAccess(library, hides);

  // ------------------------------------------------------------------ chapters, pages, progress

  function chapterOr404(user: User, id: number) {
    const c = library.chapter(id);
    if (!c || (c.adult && hides(user))) throw new HttpError(404, msg('Chapter not found'));
    return c;
  }

  router.get('/api/chapters/:id', 'user', async (ctx) => {
    const c = await chapterOr404(ctx.user, int(ctx.params.id, 'id'));
    const progress = progressMap(db, ctx.user.id, [c.series_id]);
    return {
      id: c.id,
      series_id: c.series_id,
      series_title: c.series_title,
      series_type: c.series_type,
      number: c.number,
      title: c.title,
      volume: c.volume,
      label: c.label,
      version: c.version,
      pages: c.page_list,
      prev: brief(c.prev, progress),
      next: brief(c.next, progress),
      progress: progressJson(progress.get(c.id)),
    };
  });

  router.get('/api/chapters/:id/pages/:index', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const index = int(ctx.params.index, 'index', { min: 0 });
    const s = library.seriesOfChapter(id);
    if (!s || (s.adult && hides(ctx.user))) throw new HttpError(404, msg('Chapter not found'));
    // `?v=` only makes the address change with the file: the server's own version names the copies, so a
    // made-up one can't fill the disk with copies of the same page (1.34.0)
    const v = library.chapterVersion(id);
    if (!v) throw new HttpError(404, msg('Chapter not found'));
    const cache = 'private, max-age=2592000, immutable';
    // a narrower or lighter copy (1.25.0): `?w=` the pixels the phone shows it at, `&lite=1` on slow connections
    const w = Number(ctx.url.searchParams.get('w')) || 0;
    const lite = ctx.url.searchParams.get('lite') === '1';
    if (w > 0 || lite) {
      const want = { width: pageWidth(w || 1080), quality: lite ? PAGE_QUALITY.lite : PAGE_QUALITY.normal };
      const shrunkTag = `"p${id}-${index}-${v}-${want.width}-${want.quality}"`;
      if (ctx.req.headers['if-none-match'] === shrunkTag) return sendBytes(ctx, Buffer.alloc(0), 'image/webp', cache, shrunkTag);
      const name = library.pageName(id, index);
      if (!name) throw new HttpError(404, msg('No such page'));
      const source = (i: number) => () => library.page(id, i)?.data ?? null;
      // a phone loading it ahead says so (Purpose: prefetch): the pages being looked at go first
      const ahead = /prefetch/i.test(String(ctx.req.headers['purpose'] ?? ctx.req.headers['sec-purpose'] ?? ''));
      const got = await shrinker.get(`page:${id}:${v}:${index}`, imageType(name), want, source(index), 'page', ahead);
      // the next pages too (in order, behind what anybody waits for), so the phone finds them made
      const count = library.pageCount(id);
      for (let i = index + 1; i < Math.min(count, index + 1 + AHEAD_PAGES); i++) {
        const next = library.pageName(id, i);
        if (next) shrinker.ahead(`page:${id}:${v}:${i}`, imageType(next), want, source(i));
      }
      if (got !== 'original') {
        const sent = await sendFile(ctx, got.path, got.type, cache, shrunkTag);
        if (sent) return sent;
      }
    }
    const etag = `"p${id}-${index}-${v}"`;
    if (ctx.req.headers['if-none-match'] === etag) return sendBytes(ctx, Buffer.alloc(0), 'image/jpeg', cache, etag);
    let page;
    try {
      page = await library.pageAsync(id, index);
    } catch (e) {
      console.error(`Chapter ${id}, page ${index}:`, (e as Error).message);
      throw new HttpError(500, msg('Can\'t read this chapter\'s file. The server log has the details.'));
    }
    if (!page) throw new HttpError(404, msg('No such page'));
    return sendBytes(ctx, page.data, imageType(page.name), cache, etag);
  });

  router.get('/api/chapters/:id/file', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    chapterOr404(ctx.user, id);
    const path = library.chapterFile(id);
    if (!path) throw new HttpError(404, msg('This chapter is a folder of images, not one file'));
    const sent = await sendWholeFile(ctx.res, path, 200, {
      'Content-Type': 'application/vnd.comicbook+zip',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.split(/[\\/]/).pop() ?? 'chapter.cbz')}`,
    });
    if (!sent) throw new HttpError(404, msg('Chapter not found'));
    return HANDLED;
  });

  router.put('/api/progress/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const series = library.seriesOfChapter(id);
    if (!series || (series.adult && hides(ctx.user))) throw new HttpError(404, msg('Chapter not found'));
    const chapter = series.chapter_list.find((c) => c.id === id)!;
    const page = int(body.page as number, 'page', { min: 0, fallback: 0 });
    const pages = body.pages === null || body.pages === undefined ? chapter.pages : int(body.pages as number, 'pages', { min: 1 });
    const completed = bool(body.completed, 'completed') ?? null;
    let offset: number | null = null;
    if (body.offset !== undefined && body.offset !== null) {
      if (typeof body.offset !== 'number' || !Number.isFinite(body.offset) || body.offset < 0 || body.offset > 1) {
        throw new HttpError(400, 'offset must be a number from 0 to 1');
      }
      offset = body.offset;
    }
    const saved = saveProgress(db, ctx.user.id, id, series.id, page, pages, completed, offset);
    if (saved.completed) {
      if (advanceStatus(db, ctx.user.id, series)) lists.schedule(ctx.user.id, series.id, 'status');
      lists.schedule(ctx.user.id, series.id);
    }
    return progressJson(saved);
  });

  router.post('/api/progress', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    const read = bool(body.read, 'read') ?? true;
    const ids = new Set(Array.isArray(body.chapter_ids) ? body.chapter_ids.filter((x): x is number => Number.isInteger(x)) : []);
    const series = visibleSeries(ctx.user);
    const picked: { id: number; series_id: number; pages: number | null }[] = [];
    if (body.series_id !== undefined && body.series_id !== null) {
      const sid = int(body.series_id as number, 'series_id');
      const s = series.find((x) => x.id === sid);
      if (!s) throw new HttpError(404, msg('Series not found'));
      const upTo = typeof body.up_to === 'number' ? body.up_to : null;
      for (const c of s.chapter_list) if (upTo === null || c.number <= upTo) ids.add(c.id);
    }
    for (const s of series) for (const c of s.chapter_list) if (ids.has(c.id)) picked.push({ id: c.id, series_id: s.id, pages: c.pages });
    const changed = markRead(db, ctx.user.id, picked, read);
    if (read)
      for (const sid of new Set(picked.map((c) => c.series_id))) {
        const s = series.find((x) => x.id === sid);
        if (s && advanceStatus(db, ctx.user.id, s)) lists.schedule(ctx.user.id, sid, 'status');
        lists.schedule(ctx.user.id, sid);
      }
    return { changed };
  });
}
