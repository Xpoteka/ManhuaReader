/**
 * Admin: the library folders and their scans (and the download webhook that asks for one), the security
 * log, the 18+ check and metadata matches.
 */
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Accounts, User } from '../auth.ts';
import type { Books } from '../books.ts';
import type { Chaptarr } from '../chaptarr.ts';
import type { Db, Settings } from '../db.ts';
import { Doubles } from '../doubles.ts';
import { allowedPath, folderPlaces, inside, listFolders, mountHow, notMountedHelp, readMounts, realPath } from '../folders.ts';
import { bool, HttpError, int, readJson, type Router, str } from '../http.ts';
import { msg, requestLanguage, sayIn } from '../i18n.ts';
import { type Library, LIBRARY_KINDS, type LibraryKind } from '../library.ts';
import type { Metadata } from '../metadata.ts';
import { hookSecret, sameSecret, seriesAccess } from './shared.ts';

export type LibraryAdminDeps = {
  db: Db;
  settings: Settings;
  accounts: Accounts;
  library: Library;
  books: Books;
  chaptarr: Chaptarr;
  metadata: Metadata;
  metadataOn: () => boolean;
  hides: (u: User) => boolean;
  /** The folders an admin may add as libraries (empty: any). */
  libraryRoots: string[];
  /** Where the container's mounts are listed (AppOptions.mountInfo). */
  mountInfo?: string;
  /** The data folder and the web build: never offered as libraries. */
  dataDir: string;
  webRoot?: string | null;
};

export function libraryAdminRoutes(router: Router, deps: LibraryAdminDeps): void {
  const { db, settings, accounts, library, books, chaptarr, metadata, metadataOn, hides, libraryRoots } = deps;

  // ------------------------------------------------------------------ library folders (admin)

  function libraryStatus() {
    return {
      libraries: library.libraries(),
      scan: { ...library.status, running: library.busy },
      counts: { ...library.counts(), ...metadata.counts(), ...books.counts() },
      books_scan: { ...books.status, running: books.busy },
      chaptarr: { connected: chaptarr.configured, ...chaptarr.last },
      metadata: metadataOn(),
    };
  }

  router.get('/api/admin/library', 'admin', () => libraryStatus());

  function folderOptions() {
    return { roots: libraryRoots, mounts: readMounts(deps.mountInfo), hidden: [deps.dataDir, deps.webRoot ?? ''] };
  }

  /**
   * The folder browser behind Settings › Library › Add a library (1.22.0). Without a path: the places
   * to start from (the mounted folders and MANHUAREADER_LIBRARY_ROOTS). With one: the folders in it.
   */
  router.get('/api/admin/folders', 'admin', (ctx) => {
    const o = folderOptions();
    const places = folderPlaces(o);
    const libs = library.libraries();
    const libOf = (p: string) => {
      const l = libs.find((x) => x.path === p);
      return l ? { id: l.id, kind: l.kind } : null;
    };
    const placeList = places.map((p) => ({ path: p, exists: existsSync(p), library: libOf(p) }));
    const asked = (ctx.url.searchParams.get('path') ?? '').trim();
    if (!asked) return { places: placeList, path: null, parent: null, folders: [], more: false };
    const path = resolve(asked);
    if (!existsSync(path)) throw new HttpError(404, notMountedHelp(path, places, sayIn(requestLanguage(ctx.req))));
    if (!allowedPath(path, o) || !allowedPath(realPath(path), o))
      throw new HttpError(400, msg('Only folders in {places} can be libraries: the folders mounted into ManhuaReader.', { places: places.join(', ') }));
    if (!statSync(path).isDirectory()) throw new HttpError(400, msg('{path} is a file, not a folder', { path }));
    let listed: ReturnType<typeof listFolders>;
    try {
      listed = listFolders(path);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const place = places.find((p) => inside(path, p));
    const up = resolve(path, '..');
    const parent = path === place || up === path || (place && !inside(up, place)) ? null : up;
    return {
      places: placeList,
      path,
      parent,
      library: libOf(path),
      // a library inside another one, or holding one, would show its series twice
      overlaps: libs.filter((l) => l.path !== path && (inside(path, l.path) || inside(l.path, path))).map((l) => l.path),
      folders: listed.folders.filter((f) => allowedPath(f.path, o)).map((f) => ({ ...f, library: libOf(f.path) })),
      more: listed.more,
    };
  });

  router.post('/api/admin/libraries', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const path = str(body.path, 'path') ?? '';
    const kind = (str(body.kind, 'kind', { optional: true }) ?? 'comics') as LibraryKind;
    if (!LIBRARY_KINDS.includes(kind)) throw new HttpError(400, 'kind is comics or books');
    if (!path.trim()) throw new HttpError(400, msg('Choose a folder, or type it as ManhuaReader sees it, like /library.'));
    const resolved = resolve(path.trim());
    const o = folderOptions();
    if (!existsSync(resolved)) throw new HttpError(400, notMountedHelp(resolved, folderPlaces(o), sayIn(requestLanguage(ctx.req))));
    if (!allowedPath(resolved, o) || !allowedPath(realPath(resolved), o)) {
      const places = folderPlaces(o);
      const say = sayIn(requestLanguage(ctx.req));
      throw new HttpError(400, `${say('Libraries must be in {places}: the folders mounted into ManhuaReader.', { places: places.join(', ') })} ${mountHow(resolved, say)}`);
    }
    accounts.log('library_added', { user: ctx.user, ip: ctx.ip, detail: resolved });
    try {
      library.addLibrary(path, true, kind);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (kind === 'books') void books.scan();
    else void library.scan();
    books.touch();
    return libraryStatus();
  });

  router.delete('/api/admin/libraries/:id', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    accounts.log('library_removed', { user: ctx.user, ip: ctx.ip, detail: library.libraries().find((l) => l.id === id)?.path ?? String(id) });
    library.removeLibrary(id);
    books.touch();
    return libraryStatus();
  });

  router.post('/api/admin/library/scan', 'admin', async (ctx) => {
    const body = await readJson(ctx.req).catch(() => ({}) as Record<string, unknown>);
    const scan = Promise.all([library.scan(), books.scan()]);
    if (body.wait === true) await scan;
    return libraryStatus();
  });

  /** ManhuaScraper's download webhook (or anything else): scan the named folder now. */
  router.post('/api/library/changed', 'open', async (ctx) => {
    if (!ctx.origin.home) throw new HttpError(403, msg('Only from the home network'));
    // Bearer <secret>, or HTTP Basic with the secret as the password (what Chaptarr's and Readarr's webhooks send)
    const auth = String(ctx.req.headers.authorization ?? '');
    const basic = /^basic\s+(.+)$/i.exec(auth);
    const basicPass = basic ? Buffer.from(basic[1], 'base64').toString('utf8').split(':').slice(1).join(':') : null;
    const given = ctx.token ?? basicPass ?? ctx.url.searchParams.get('secret');
    if (!given || !sameSecret(given, hookSecret(settings))) throw new HttpError(401, msg('Wrong or missing secret (Settings › Library shows it)'));
    const body = await readJson(ctx.req).catch(() => ({}) as Record<string, unknown>);
    // Chaptarr / Readarr send {eventType, book, author, bookFiles…}: their books are in book libraries
    if (typeof body.eventType === 'string' || basicPass !== null || !library.comicLibraries().length) {
      void books.scan();
      return { ok: true, scanning: 'books' };
    }
    const folder = typeof (body.series as { folder?: unknown })?.folder === 'string' ? (body.series as { folder: string }).folder : null;
    const file = typeof (body.chapter as { file?: unknown })?.file === 'string' ? (body.chapter as { file: string }).file : null;
    const targets = library.targetsFor(folder ?? file ?? '');
    void library.scan(targets.length ? targets : undefined);
    return { ok: true, scanning: targets.length ? targets.length : 'all' };
  });

  // ------------------------------------------------------------------ security (admin)

  /** Sign-ins, wrong passwords and admin changes, newest first. */
  router.get('/api/admin/security-log', 'admin', (ctx) => {
    const q = ctx.url.searchParams;
    return accounts.logEntries({
      limit: int(q.get('limit'), 'limit', { min: 1, max: 500, fallback: 100 }),
      before: q.get('before') ? int(q.get('before'), 'before') : null,
      userId: q.get('user') ? int(q.get('user'), 'user') : null,
    });
  });

  const MATURE_GENRES = new Set(['mature', 'ecchi', 'smut', 'adult', 'hentai', 'erotica', 'pornographic']);

  /**
   * Series shown to accounts without 18+ that might be 18+: no admin choice, not flagged, and either
   * not matched on any site (nothing to go by) or with mature genres or tags.
   */
  router.get('/api/admin/adult-check', 'admin', () => {
    const out: { series_id: number; title: string; reasons: string[] }[] = [];
    const checked = new Map<number, { matched_by: string | null; adult_override: number | null; genres: string[]; tags: string[]; hasData: boolean }>();
    // Stream row by row so large series_meta.data blobs are never buffered all at once in memory.
    const iter = db
      .prepare('SELECT series_id, data, matched_by, adult_override FROM series_meta')
      .iterate() as Iterable<{ series_id: number; data: string | null; matched_by: string | null; adult_override: number | null }>;
    for (const r of iter) {
      let data: { genres?: string[]; tags?: { name: string; adult?: boolean }[] } | null = null;
      try {
        data = r.data ? JSON.parse(r.data) : null;
      } catch {
        data = null;
      }
      checked.set(r.series_id, {
        matched_by: r.matched_by,
        adult_override: r.adult_override,
        hasData: !!data,
        genres: (data?.genres ?? []).filter((g) => MATURE_GENRES.has(g.toLowerCase())),
        tags: (data?.tags ?? []).filter((t) => t.adult || MATURE_GENRES.has(t.name.toLowerCase())).map((t) => t.name).slice(0, 5),
      });
    }
    for (const s of library.allSeries()) {
      if (s.adult) continue;
      const row = checked.get(s.id);
      if (row && row.adult_override !== null) continue; // an admin said "not 18+"
      const reasons: string[] = [];
      if (!row?.hasData) reasons.push(row?.matched_by === 'none' ? 'No match on AniList, MangaUpdates or MangaDex' : 'No details looked up yet');
      if (row?.genres.length) reasons.push(`Genres: ${row.genres.join(', ')}`);
      if (row?.tags.length) reasons.push(`Tags: ${row.tags.join(', ')}`);
      if (reasons.length) out.push({ series_id: s.id, title: s.title, reasons });
    }
    return { series: out.sort((a, b) => a.title.localeCompare(b.title)), checked: library.allSeries().length };
  });

  // ------------------------------------------------------------------ double series (admin, 1.50.0)

  const doubles = new Doubles(db, library);

  router.get('/api/admin/doubles', 'admin', () => doubles.list());

  router.post('/api/admin/doubles/merge', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const from = int(body.from as number, 'from');
    const into = int(body.into as number, 'into');
    const [a, b] = [library.seriesById(from), library.seriesById(into)];
    if (!a || !b || from === into) throw new HttpError(404, msg('Series not found'));
    const detail = `${a.title} (${library.seriesFiles(from)?.folder}) → ${b.title} (${library.seriesFiles(into)?.folder})`;
    doubles.merge(from, into, ctx.user.id);
    accounts.log('series_merged', { user: ctx.user, ip: ctx.ip, detail });
    return doubles.list();
  });

  router.post('/api/admin/doubles/apart', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is number => Number.isInteger(x) && !!library.seriesById(x as number)) : [];
    if (ids.length < 2 || ids.length > 20) throw new HttpError(400, 'ids: two series or more');
    doubles.setApart(ids);
    return doubles.list();
  });

  router.delete('/api/admin/doubles/:id', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!doubles.undo(id)) throw new HttpError(404, msg('Series not found'));
    accounts.log('series_unmerged', { user: ctx.user, ip: ctx.ip, detail: library.seriesById(id)?.title ?? String(id) });
    return doubles.list();
  });

  /** For the apps with chapters saved on the device: where those of a merged folder belong now. */
  router.get('/api/merged', 'user', (ctx) => doubles.moved(seriesAccess(library, hides).seesSeries(ctx.user)));

  // ------------------------------------------------------------------ matches (admin)

  router.get('/api/admin/matches', 'admin', () => metadata.unmatched());

  router.get('/api/series/:id/match', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const s = library.seriesById(id);
    if (!s) throw new HttpError(404, msg('Series not found'));
    const row = metadata.row(id);
    const q = (ctx.url.searchParams.get('q') ?? '').trim() || s.title;
    let candidates: Awaited<ReturnType<typeof metadata.search>> = [];
    try {
      candidates = await metadata.search(q, [q, s.title], { type: s.type, year: s.year });
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
    const files = library.seriesFiles(id);
    return {
      series_id: id,
      title: s.title,
      folder: files?.folder ?? null,
      matched_by: row?.matched_by ?? null,
      manual: !!row?.manual,
      ids: { anilist: row?.anilist_id ?? null, mal: row?.mal_id ?? null, mangadex: row?.mangadex_id ?? null, mangaupdates: row?.mangaupdates_id ?? null },
      adult_override: row?.adult_override === null || row?.adult_override === undefined ? null : !!row.adult_override,
      candidates,
    };
  });

  router.put('/api/series/:id/match', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!library.seriesById(id)) throw new HttpError(404, msg('Series not found'));
    const body = await readJson(ctx.req);
    if (body.auto === true) await metadata.setMatch(id, 'auto');
    else if (body.none === true) await metadata.setMatch(id, 'none');
    else {
      const num = (v: unknown, k: string) => (v === null || v === undefined || v === '' ? null : int(v as number, k, { min: 1 }));
      const md = typeof body.mangadex === 'string' && /^[0-9a-f-]{36}$/i.test(body.mangadex) ? body.mangadex.toLowerCase() : null;
      await metadata.setMatch(id, {
        anilist: num(body.anilist, 'anilist'),
        mal: num(body.mal, 'mal'),
        mangaupdates: num(body.mangaupdates, 'mangaupdates'),
        mangadex: md,
      });
    }
    library.touch();
    return { ok: true, metadata: metadata.state(id) };
  });

  router.put('/api/chapters/:id/side', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const series = library.seriesOfChapter(id);
    if (!series) throw new HttpError(404, msg('Chapter not found'));
    const body = await readJson(ctx.req);
    library.setSide(id, body.side === null ? null : (bool(body.side, 'side') ?? null));
    const c = library.seriesOfChapter(id)?.chapter_list.find((x) => x.id === id);
    return { id, label: c?.label ?? null, aside: !!c?.aside };
  });

  router.put('/api/series/:id/adult', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!library.seriesById(id)) throw new HttpError(404, msg('Series not found'));
    const body = await readJson(ctx.req);
    const v = body.adult === null ? null : bool(body.adult, 'adult');
    metadata.setAdult(id, v ?? null);
    library.touch();
    accounts.log('series_adult', {
      user: ctx.user,
      ip: ctx.ip,
      detail: `${library.seriesById(id)!.title}: ${v === null ? 'automatic' : v ? '18+' : 'not 18+'}`,
    });
    return { series_id: id, adult: library.seriesById(id)!.adult, override: v ?? null };
  });

  /** The same for many series at once (the 18+ check). */
  router.post('/api/admin/adult', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const ids = Array.isArray(body.series_ids) ? body.series_ids.filter((x): x is number => Number.isInteger(x)) : [];
    const v = body.adult === null ? null : bool(body.adult, 'adult');
    let changed = 0;
    for (const id of ids) {
      if (!library.seriesById(id)) continue;
      metadata.setAdult(id, v ?? null);
      changed++;
    }
    library.touch();
    accounts.log('series_adult', { user: ctx.user, ip: ctx.ip, detail: `${changed} series: ${v === null ? 'automatic' : v ? '18+' : 'not 18+'}` });
    return { changed };
  });
}
