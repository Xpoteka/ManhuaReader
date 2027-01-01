/**
 * Reading: chapters (with cached ThumbHash & gutter-aligned slice plans), pages (with content-adaptive
 * WebP/AVIF/JXL & slice crops), resumable binary Chapter Packs (`/pack`), chapter files, and progress.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';

import type { User } from '../auth.ts';
import type { Db } from '../db.ts';
import { bool, type Ctx, HANDLED, HttpError, int, openFile, readJson, type Router, sendOpenFile, sendWholeFile } from '../http.ts';
import { msg } from '../i18n.ts';
import { imageType } from '../images.ts';
import type { Library, PageInfo } from '../library.ts';
import type { ListSync } from '../listsync.ts';
import { buildPackHeader, PACK_ENTRY_BYTES, PACK_HEADER_BYTES, type PackEntry, WHOLE_PAGE_SLICE } from '../pack.ts';
import { advanceStatus, brief, markRead, progressJson, progressMap, saveProgress } from '../reading.ts';
import { AHEAD_PAGES, canAvif, canWebp, type CropRect, type OutputFormat, PAGE_QUALITY, type PageLayout, pageWidth, type Rank, type Shrinker, type Want } from '../shrink.ts';
import { type PageSlice, SLICE_MIN_HEIGHT } from '../slice.ts';
import { sendBytes, sendFile, seriesAccess } from './shared.ts';

/** Budget (ms) for inline tall-page layout analysis on cold chapter open (starting at the user's opening page). */
const QUICK_TALL_BUDGET_MS = 4_000;

export type ChapterDeps = {
  db: Db;
  library: Library;
  lists: ListSync;
  shrinker: Shrinker;
  hides: (u: User) => boolean;
};

type LayoutRow = { page_index: number; thumbhash: string | null; slices: string | null };

function parseFmt(ctx: Ctx): { explicit: OutputFormat | null; acceptsAvif: boolean; acceptsJxl: boolean } {
  const f = ctx.url.searchParams.get('fmt');
  const explicit: OutputFormat | null = f === 'avif' || f === 'jxl' || f === 'webp' ? f : null;
  const codecs = String(ctx.req.headers['x-mr-codecs'] ?? '').toLowerCase();
  const accept = String(ctx.req.headers.accept ?? '').toLowerCase();
  return {
    explicit,
    acceptsAvif: explicit === 'avif' || /\bavif\b/.test(codecs) || (!codecs && accept.includes('image/avif')),
    acceptsJxl: explicit === 'jxl' || /\bjxl\b/.test(codecs) || (!codecs && accept.includes('image/jxl')),
  };
}

function qualityFromParams(url: URL): { w: number; lite: boolean; ultra: boolean; quality: number } {
  const w = Number(url.searchParams.get('w')) || 0;
  const lite = url.searchParams.get('lite') === '1';
  const ultra = url.searchParams.get('ultra') === '1';
  const quality = ultra ? PAGE_QUALITY.ultra : lite ? PAGE_QUALITY.lite : PAGE_QUALITY.normal;
  return { w, lite, ultra, quality };
}

export function chapterRoutes(router: Router, deps: ChapterDeps): void {
  const { db, library, lists, shrinker, hides } = deps;
  const { visibleSeries } = seriesAccess(library, hides);
  const packJobs = new Map<string, Promise<string | null>>();

  function chapterOr404(user: User, id: number) {
    const c = library.chapter(id);
    if (!c || (c.adult && hides(user))) throw new HttpError(404, msg('Chapter not found'));
    return c;
  }

  function loadLayouts(chapterId: number, version: string): Map<number, PageLayout> {
    const rows = db
      .prepare('SELECT page_index, thumbhash, slices FROM page_layouts WHERE chapter_id = ? AND version = ?')
      .all(chapterId, version) as LayoutRow[];
    const map = new Map<number, PageLayout>();
    for (const r of rows) {
      let slices: PageSlice[] | null = null;
      if (r.slices) {
        try {
          slices = JSON.parse(r.slices) as PageSlice[];
        } catch {
          slices = null;
        }
      }
      map.set(r.page_index, { thumbhash: r.thumbhash ?? '', slices });
    }
    return map;
  }

  function saveLayout(chapterId: number, version: string, pageIndex: number, layout: PageLayout): void {
    try {
      db.prepare(
        `INSERT INTO page_layouts (chapter_id, version, page_index, thumbhash, slices) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chapter_id, version, page_index) DO UPDATE SET thumbhash = excluded.thumbhash, slices = excluded.slices`,
      ).run(chapterId, version, pageIndex, layout.thumbhash || null, layout.slices ? JSON.stringify(layout.slices) : null);
    } catch {
      // chapter deleted or DB busy: non-fatal
    }
  }

  async function ensurePageLayout(chapterId: number, version: string, pageIndex: number, rank: Rank = 'now'): Promise<PageLayout | null> {
    const cached = loadLayouts(chapterId, version).get(pageIndex);
    if (cached) return cached;
    const name = library.pageName(chapterId, pageIndex);
    if (!name) return null;
    const layout = await shrinker.analyze(
      `layout:${chapterId}:${version}:${pageIndex}`,
      imageType(name),
      () => library.pageAsync(chapterId, pageIndex).then((p) => p?.data ?? null),
      rank,
    );
    if (layout) saveLayout(chapterId, version, pageIndex, layout);
    return layout;
  }

  /** Background analyzer for remaining chapter pages (ThumbHash + tall-strip slice plan). */
  function analyzeChapterBackground(chapterId: number, version: string, indices: number[]): void {
    if (!shrinker.enabled || !indices.length) return;
    void (async () => {
      for (const i of indices) {
        if (!shrinker.enabled) break;
        await ensurePageLayout(chapterId, version, i, 'idle');
      }
    })();
  }

  /** Pre-warms remaining sibling slices of the current page and up to 2 upcoming pages already in `page_layouts`. */
  function prewarmSlices(
    chapterId: number,
    version: string,
    index: number,
    pages: [string, number | null, number | null][],
    targetWidth: number,
    quality: number,
    explicit: OutputFormat | null,
    acceptsAvif: boolean,
    source: (i: number) => () => Promise<Buffer | null>,
    currentCrops?: CropRect[],
  ): void {
    const cur = pages[index];
    if (cur?.[0] && currentCrops && currentCrops.length > 1) {
      const [curName, curW, curH] = cur;
      const curType = imageType(curName);
      const curKey = `page:${chapterId}:${version}:${index}`;
      if (explicit === 'avif') {
        const curAvifCrops = currentCrops.filter((c) => canAvif(curW, curH, targetWidth, c));
        if (curAvifCrops.length > 0) {
          shrinker.ahead(curKey, curType, { width: targetWidth, quality, crop: curAvifCrops[0], format: 'avif' }, source(index), curAvifCrops);
        }
      } else {
        shrinker.ahead(curKey, curType, { width: targetWidth, quality, crop: currentCrops[0], format: explicit ?? 'webp' }, source(index), currentCrops);
        if (!explicit && acceptsAvif) {
          const curAvifCrops = currentCrops.filter((c) => canAvif(curW, curH, targetWidth, c));
          if (curAvifCrops.length > 0) {
            shrinker.ahead(curKey, curType, { width: targetWidth, quality, crop: curAvifCrops[0], format: 'avif' }, source(index), curAvifCrops);
          }
        }
      }
    }
    const layouts = loadLayouts(chapterId, version);
    for (let i = index + 1; i < Math.min(pages.length, index + 3); i++) {
      const next = pages[i];
      if (!next?.[0]) continue;
      const [nextName, nextW, nextH] = next;
      const nextType = imageType(nextName);
      if (!shrinker.reads(nextType)) continue;
      const nextLayout = layouts.get(i);
      if (!nextLayout) continue;
      const nextCrops = nextLayout.slices
        ?.filter((sl): sl is Extract<PageSlice, { kind: 'img' }> => sl.kind === 'img')
        .map((sl) => ({ y: sl.y, h: sl.h }));
      const nextKey = `page:${chapterId}:${version}:${i}`;
      if (nextCrops && nextCrops.length > 0) {
        if (explicit === 'avif') {
          const nextAvifCrops = nextCrops.filter((c) => canAvif(nextW, nextH, targetWidth, c));
          if (nextAvifCrops.length > 0) {
            shrinker.ahead(nextKey, nextType, { width: targetWidth, quality, crop: nextAvifCrops[0], format: 'avif' }, source(i), nextAvifCrops);
          }
        } else {
          shrinker.ahead(nextKey, nextType, { width: targetWidth, quality, crop: nextCrops[0], format: explicit ?? 'webp' }, source(i), nextCrops);
          if (!explicit && acceptsAvif) {
            const nextAvifCrops = nextCrops.filter((c) => canAvif(nextW, nextH, targetWidth, c));
            if (nextAvifCrops.length > 0) {
              shrinker.ahead(nextKey, nextType, { width: targetWidth, quality, crop: nextAvifCrops[0], format: 'avif' }, source(i), nextAvifCrops);
            }
          }
        }
      } else {
        if (explicit !== 'avif' || canAvif(nextW, nextH, targetWidth)) {
          shrinker.ahead(nextKey, nextType, { width: targetWidth, quality, format: explicit ?? 'webp' }, source(i));
        }
        if (!explicit && acceptsAvif && canAvif(nextW, nextH, targetWidth)) {
          shrinker.ahead(nextKey, nextType, { width: targetWidth, quality, format: 'avif' }, source(i));
        }
      }
    }
  }

  function decoratePage(page: PageInfo, layout: PageLayout | undefined, allowSlices = true) {
    if (!layout) return page;
    const decorated: PageInfo & {
      thumbhash?: string;
      slices?: (
        | { kind: 'img'; y: number; h: number; slice: number; url: string; thumbhash?: string }
        | { kind: 'gutter'; y: number; h: number; color: string }
      )[];
    } = { ...page };
    if (layout.thumbhash) decorated.thumbhash = layout.thumbhash;
    if (allowSlices && layout.slices?.length) {
      decorated.slices = layout.slices.map((s) =>
        s.kind === 'gutter'
          ? s
          : {
              kind: 'img',
              y: s.y,
              h: s.h,
              slice: s.slice,
              url: `${page.url}${page.url.includes('?') ? '&' : '?'}slice=${s.slice}`,
              ...(s.thumbhash ? { thumbhash: s.thumbhash } : {}),
            },
      );
    }
    return decorated;
  }

  // ------------------------------------------------------------------ chapters, pages, packs, progress

  router.get('/api/chapters/:id', 'user', async (ctx) => {
    const c = chapterOr404(ctx.user, int(ctx.params.id, 'id'));
    const progress = progressMap(db, ctx.user.id, [c.series_id]);
    const layouts = loadLayouts(c.id, c.version);
    const pageMeta = library.chapterPages(c.id)?.pages;
    const canProcessPage = (index: number): boolean => {
      if (!shrinker.enabled) return false;
      const name = pageMeta?.[index]?.[0];
      return !!name && shrinker.reads(imageType(name));
    };

    const saved = progress.get(c.id);
    const maxIndex = Math.max(0, c.page_list.length - 1);
    const openPage = saved && !saved.completed ? Math.max(0, Math.min(saved.page, maxIndex)) : 0;

    // Warm missing layouts in the background; if tall pages exist on cold open, give the first 2 from openPage a brief budget
    const missing = c.page_list.filter((p) => !layouts.has(p.index) && canProcessPage(p.index));
    if (missing.length && shrinker.enabled) {
      const ordered = [...missing.filter((p) => p.index >= openPage), ...missing.filter((p) => p.index < openPage)];
      const quickTall = ordered.filter((p) => (p.height ?? 0) > SLICE_MIN_HEIGHT).slice(0, 2);
      if (quickTall.length) {
        let timedOut = false;
        const quickWork = (async () => {
          for (const p of quickTall) {
            if (timedOut) break;
            const layout = await ensurePageLayout(c.id, c.version, p.index);
            if (layout) layouts.set(p.index, layout);
          }
        })();
        let t: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          quickWork,
          new Promise<void>((r) => {
            t = setTimeout(() => {
              timedOut = true;
              r();
            }, QUICK_TALL_BUDGET_MS);
          }),
        ]).finally(() => clearTimeout(t));
      }
      const rest = ordered.map((p) => p.index).filter((i) => !layouts.has(i));
      analyzeChapterBackground(c.id, c.version, rest);
    }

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
      pack_url: `/api/chapters/${c.id}/pack?v=${c.version}`,
      pages: c.page_list.map((p) => decoratePage(p, layouts.get(p.index), canProcessPage(p.index))),
      prev: brief(c.prev, progress),
      next: brief(c.next, progress),
      progress: progressJson(progress.get(c.id)),
    };
  });

  router.get('/api/chapters/:id/pages/:index', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const index = int(ctx.params.index, 'index', { min: 0 });
    const access = library.chapterAccess(id);
    if (!access || (access.adult && hides(ctx.user))) throw new HttpError(404, msg('Chapter not found'));
    const meta = library.chapterPages(id);
    if (!meta) throw new HttpError(404, msg('Chapter not found'));
    const v = meta.version;
    const cache = 'private, max-age=2592000, immutable';
    const { w, lite, ultra, quality } = qualityFromParams(ctx.url);
    const sliceParam = ctx.url.searchParams.get('slice');
    const sliceNum = sliceParam !== null ? int(sliceParam, 'slice', { min: 0 }) : null;
    const { explicit, acceptsAvif } = parseFmt(ctx);
    shrinker.asked();

    if (w > 0 || lite || ultra || sliceNum !== null || explicit !== null) {
      const entry = meta.pages[index];
      if (!entry?.[0]) throw new HttpError(404, msg('No such page'));
      const [name, pageW, pageH] = entry;
      const mime = imageType(name);
      let crop: CropRect | undefined;
      let pageCrops: CropRect[] | undefined;
      if (sliceNum !== null) {
        if (!shrinker.enabled || !shrinker.reads(mime)) {
          throw new HttpError(404, msg('No such page'), { 'Cache-Control': 'no-store' });
        }
        const layout = await ensurePageLayout(id, v, index);
        const foundSlice = layout?.slices?.find((sl) => sl.kind === 'img' && sl.slice === sliceNum);
        if (!foundSlice || foundSlice.kind !== 'img') throw new HttpError(404, msg('No such page'), { 'Cache-Control': 'no-store' });
        crop = { y: foundSlice.y, h: foundSlice.h };
        pageCrops = layout?.slices
          ?.filter((sl): sl is Extract<PageSlice, { kind: 'img' }> => sl.kind === 'img')
          .map((sl) => ({ y: sl.y, h: sl.h }));
      }
      const targetWidth = pageWidth(w || 1080);
      const baseKey = `page:${id}:${v}:${index}`;
      const source = (i: number) => () => library.pageAsync(id, i).then((p) => p?.data ?? null);
      const ahead = /prefetch/i.test(String(ctx.req.headers['purpose'] ?? ctx.req.headers['sec-purpose'] ?? ''));
      const avifAllowed = acceptsAvif && canAvif(pageW, pageH, targetWidth, crop);

      // Dual-pipeline negotiation (docs/resilient-reading-paper.md §4.4):
      // - Explicit `?fmt=avif|jxl`: encode/wait directly for requested format.
      // - Implicit AVIF-capable client (`X-MR-Codecs: avif,webp`): serve cached AVIF immediately if already
      //   pre-warmed on disk; otherwise serve fast WebP now (< 150 ms) and pre-warm AVIF in background
      //   (within the WASM AVIF pixel budget so giant un-sliced strips never spike container RSS)!
      let want: Want = { width: targetWidth, quality, crop, format: explicit ?? 'webp' };
      const avifWant: Want = { width: targetWidth, quality, crop, format: 'avif' };
      const cachedAvif = !explicit && avifAllowed ? shrinker.find(baseKey, avifWant) : null;
      if (cachedAvif && cachedAvif !== 'original') {
        want = avifWant;
      }

      const cropTag = crop ? `-s${sliceNum}` : '';
      const fmtTag = (want.format ?? 'webp') === 'webp' ? '' : `-${want.format}`;
      const shrunkTag = `"p${id}-${index}-${v}-${want.width}-${want.quality}${cropTag}${fmtTag}"`;
      const effectiveWebp = (want.format ?? 'webp') === 'webp' || (want.format === 'avif' && !canAvif(pageW, pageH, targetWidth, crop));
      const skipWebp = sliceNum === null && effectiveWebp && !canWebp(pageW, pageH, targetWidth);
      if (!skipWebp && ctx.req.headers['if-none-match'] === shrunkTag) {
        return sendBytes(ctx, Buffer.alloc(0), want.format === 'avif' ? 'image/avif' : want.format === 'jxl' ? 'image/jxl' : 'image/webp', cache, shrunkTag);
      }

      const getSiblings = want.format === 'avif' ? pageCrops?.filter((c) => canAvif(pageW, pageH, targetWidth, c)) : pageCrops;
      const got =
        cachedAvif && cachedAvif !== 'original'
          ? cachedAvif
          : skipWebp
            ? 'original'
            : await shrinker.get(baseKey, mime, want, source(index), 'page', ahead || !!explicit, getSiblings);

      // Background pre-warm AVIF copy for AVIF-capable clients (never blocks live WebP!)
      if (!explicit && avifAllowed && !cachedAvif) {
        const avifCrops = pageCrops?.filter((c) => canAvif(pageW, pageH, targetWidth, c));
        shrinker.ahead(baseKey, mime, avifWant, source(index), avifCrops);
      }
      // Pre-warm next pages (WebP fast line, plus AVIF extended line for pages within the AVIF pixel budget).
      // Never queue whole-page copies of tall strips (> SLICE_MIN_HEIGHT): those are sliced via analyze + prewarmSlices.
      if (sliceNum === null) {
        const count = meta.pages.length;
        for (let i = index + 1; i < Math.min(count, index + 1 + AHEAD_PAGES); i++) {
          const next = meta.pages[i];
          if (!next?.[0]) continue;
          const [nextName, nextW, nextH] = next;
          if ((nextH ?? 0) > SLICE_MIN_HEIGHT) continue;
          const nextType = imageType(nextName);
          const nextFmt = explicit ?? 'webp';
          if ((nextFmt !== 'avif' || canAvif(nextW, nextH, targetWidth)) && (nextFmt !== 'webp' || canWebp(nextW, nextH, targetWidth))) {
            shrinker.ahead(`page:${id}:${v}:${i}`, nextType, { width: targetWidth, quality, format: nextFmt }, source(i));
          }
          if (!explicit && acceptsAvif && canAvif(nextW, nextH, targetWidth)) {
            shrinker.ahead(`page:${id}:${v}:${i}`, nextType, { width: targetWidth, quality, format: 'avif' }, source(i));
          }
        }
      }
      if (got !== 'original') {
        const vary: Record<string, string> = !explicit ? { Vary: 'Accept, X-MR-Codecs' } : {};
        const sent = await sendFile(ctx, got.path, got.type, cache, shrunkTag, vary);
        if (sent) {
          if (sliceNum !== null && shrinker.enabled) {
            prewarmSlices(id, v, index, meta.pages, targetWidth, quality, explicit, acceptsAvif, source, pageCrops);
          }
          return sent;
        }
      }
      // The whole page must never stand in for a slice of it: the app would keep it for good (1.52.0 / 1.52.1).
      if (crop) {
        if (!shrinker.enabled || !shrinker.reads(mime)) {
          throw new HttpError(404, msg('No such page'), { 'Cache-Control': 'no-store' });
        }
        throw new HttpError(503, msg('This page is still being made ready'), { 'Retry-After': '1', 'Cache-Control': 'no-store' });
      }
    }
    const etag = `"p${id}-${index}-${v}"`;
    if (ctx.req.headers['if-none-match'] === etag) return sendBytes(ctx, Buffer.alloc(0), 'image/jpeg', cache, etag);
    let page;
    try {
      page = await library.pageAsync(id, index);
    } catch (e) {
      console.error(`Chapter ${id}, page ${index}:`, (e as Error).message);
      throw new HttpError(500, msg("Can't read this chapter's file. The server log has the details."));
    }
    if (!page) throw new HttpError(404, msg('No such page'));
    return sendBytes(ctx, page.data, imageType(page.name), cache, etag);
  });

  /**
   * Resumable binary Chapter-Pack endpoint (`MRPK` v1, docs/resilient-reading-paper.md §7.2).
   * Concatenates all compressed pages of a chapter into one Range-resumable binary stream so high-RTT
   * clients download an entire chapter in 1 RTT and resume at the exact byte after tunnel dropouts.
   */
  router.get('/api/chapters/:id/pack', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const c = chapterOr404(ctx.user, id);
    const { w, lite, ultra, quality } = qualityFromParams(ctx.url);
    const { explicit, acceptsAvif } = parseFmt(ctx);
    const format: OutputFormat = explicit ?? (acceptsAvif ? 'avif' : 'webp');
    const width = w > 0 || lite || ultra ? pageWidth(w || 1080) : 0;
    const packKey = createHash('sha1').update(`pack:${id}:${c.version}:${width}:${quality}:${format}`).digest('hex');
    const packDir = join(shrinker.dir, 'packs');
    const packPath = join(packDir, `${packKey}.mrpk`);
    const etag = `"pack-${packKey.slice(0, 16)}"`;
    const cache = 'private, max-age=2592000, immutable';

    if (ctx.req.headers['if-none-match'] === etag && existsSync(packPath)) {
      ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      ctx.res.end();
      return HANDLED;
    }

    if (!existsSync(packPath)) {
      let job = packJobs.get(packKey);
      if (!job) {
        job = (async () => {
          // Stream one page at a time directly to disk so building a 40-page chapter pack never buffers
          // the entire chapter twice in RAM.
          mkdirSync(packDir, { recursive: true });
          const tmp = `${packPath}.${process.pid}.${Date.now()}.tmp`;
          const pagesMeta = library.chapterPages(id)?.pages ?? [];
          const reserved = PACK_HEADER_BYTES + c.page_list.length * PACK_ENTRY_BYTES;
          const entries: PackEntry[] = [];
          const fd = openSync(tmp, 'w');
          try {
            let offset = reserved;
            if (reserved > 0) writeSync(fd, Buffer.alloc(reserved), 0, reserved, 0);
            for (const p of c.page_list) {
              const entry = pagesMeta[p.index];
              const name = entry?.[0];
              if (!name) continue;
              const [, pageW, pageH] = entry;
              const origMime = imageType(name);
              let data: Buffer | null = null;
              let mime = origMime;
              if (width > 0 && shrinker.enabled) {
                // Use cached AVIF if ready, else fast WebP (or explicit format) so packs build promptly
                const want: Want = { width, quality, format: explicit ?? 'webp' };
                const avifWant: Want = { width, quality, format: 'avif' };
                const cachedAvif = !explicit && acceptsAvif ? shrinker.find(`page:${id}:${c.version}:${p.index}`, avifWant) : null;
                const effectiveWebp = (want.format ?? 'webp') === 'webp' || (want.format === 'avif' && !canAvif(pageW, pageH, width));
                const skipWebp = effectiveWebp && !canWebp(pageW, pageH, width);
                const got =
                  cachedAvif && cachedAvif !== 'original'
                    ? cachedAvif
                    : skipWebp
                      ? 'original'
                      : await shrinker.get(
                          `page:${id}:${c.version}:${p.index}`,
                          origMime,
                          want,
                          () => library.pageAsync(id, p.index).then((pg) => pg?.data ?? null),
                          'page',
                          true,
                        );
                if (got !== 'original') {
                  data = readFileSync(got.path);
                  mime = got.type;
                }
              }
              if (!data) {
                const raw = await library.pageAsync(id, p.index);
                if (!raw) continue;
                data = raw.data;
                mime = imageType(raw.name);
              }
              writeSync(fd, data, 0, data.length, offset);
              entries.push({ pageIndex: p.index, sliceIndex: WHOLE_PAGE_SLICE, mime, offset, length: data.length });
              offset += data.length;
            }
            const header = buildPackHeader(entries, offset);
            writeSync(fd, header, 0, header.length, 0);
          } catch (e) {
            closeSync(fd);
            try {
              unlinkSync(tmp);
            } catch {
              // ignore cleanup errors
            }
            throw e;
          }
          closeSync(fd);
          renameSync(tmp, packPath);
          return packPath;
        })().finally(() => packJobs.delete(packKey));
        packJobs.set(packKey, job);
      }
      await job;
    }

    const file = await openFile(packPath);
    if (!file) throw new HttpError(404, msg('Chapter not found'));
    const size = file.size;
    const baseHeaders: Record<string, string | number> = {
      'Content-Type': 'application/x-manhua-pack',
      'Accept-Ranges': 'bytes',
      'Cache-Control': cache,
      ETag: etag,
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(ctx.req.headers.range ?? '').trim());
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      let end = range[1] && range[2] ? Number(range[2]) : size - 1;
      end = Math.min(end, size - 1);
      if (start > end || start >= size) {
        await file.handle.close();
        ctx.res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        ctx.res.end();
        return HANDLED;
      }
      start = Math.max(0, start);
      sendOpenFile(ctx.res, file, 206, { ...baseHeaders, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 }, { start, end });
      return HANDLED;
    }
    sendOpenFile(ctx.res, file, 200, { ...baseHeaders, 'Content-Length': size });
    return HANDLED;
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

  // the place alone (1.43.2): a chapter saved on the device asks where it was left without waiting for the pages
  router.get('/api/progress/:id', 'user', async (ctx) => {
    const access = library.chapterAccess(int(ctx.params.id, 'id'));
    if (!access || (access.adult && hides(ctx.user))) throw new HttpError(404, msg('Chapter not found'));
    return { progress: progressJson(progressMap(db, ctx.user.id, [access.series_id]).get(access.id)) };
  });

  router.put('/api/progress/:id', 'user', async (ctx) => {
    const rawId = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const access = library.chapterAccess(rawId);
    if (!access || (access.adult && hides(ctx.user))) throw new HttpError(404, msg('Chapter not found'));
    const page = int(body.page as number, 'page', { min: 0, fallback: 0 });
    const pages = body.pages === null || body.pages === undefined ? access.pages : int(body.pages as number, 'pages', { min: 1 });
    const completed = bool(body.completed, 'completed') ?? null;
    let offset: number | null = null;
    if (body.offset !== undefined && body.offset !== null) {
      if (typeof body.offset !== 'number' || !Number.isFinite(body.offset) || body.offset < 0 || body.offset > 1) {
        throw new HttpError(400, 'offset must be a number from 0 to 1');
      }
      offset = body.offset;
    }
    const saved = saveProgress(db, ctx.user.id, access.id, access.series_id, page, pages, completed, offset);
    if (saved.completed) {
      const series = library.seriesById(access.series_id);
      if (series && advanceStatus(db, ctx.user.id, series)) lists.schedule(ctx.user.id, access.series_id, 'status');
      lists.schedule(ctx.user.id, access.series_id);
    }
    return progressJson(saved);
  });

  router.post('/api/progress', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    const read = bool(body.read, 'read') ?? true;
    const series = visibleSeries(ctx.user);
    const ids = new Set(Array.isArray(body.chapter_ids) ? body.chapter_ids.filter((x): x is number => Number.isInteger(x)).map((x) => library.shownChapter(x)) : []);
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
