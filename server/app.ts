/**
 * ManhuaReader's server: accounts, sign-in, reading progress, each account's library and 18+
 * choices, plus the web app. Series, chapters and pages come from the library folders it reads
 * itself (library.ts), with metadata it looks up itself (metadata.ts). ManhuaScraper is optional
 * (scraper.ts): requests, missing chapters and release dates when an admin connects it.
 *
 * Everything the apps call is under /api (see docs/server.md). Anything else is the web app.
 */
import { existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { Accounts, hidesAdult, type Session, type User } from './auth.ts';
import { type Db, Settings } from './db.ts';
import { type Ctx, HANDLED, HttpError, Router, sendJson, sendWholeFile } from './http.ts';
import { imageType } from './images.ts';
import { COVER_QUALITY, COVER_SIZES, COVER_WIDTH, type CoverSize, MAX_LINE, Shrinker } from './shrink.ts';
import { AudioTranscoder } from './audiotranscode.ts';
import { bookRoutes } from './bookroutes.ts';
import { Editions } from './editions.ts';
import { accountRoutes } from './routes/accounts.ts';
import { adminRoutes } from './routes/admin.ts';
import { chapterRoutes } from './routes/chapters.ts';
import { forYouRoutes } from './routes/foryou.ts';
import { homeRoutes } from './routes/home.ts';
import { libraryRoutes } from './routes/library.ts';
import { libraryAdminRoutes } from './routes/libraryadmin.ts';
import { listRoutes } from './routes/lists.ts';
import { requestRoutes } from './routes/requests.ts';
import { seriesRoutes } from './routes/series.ts';
import { shelfRoutes } from './routes/shelf.ts';
import { Books } from './books.ts';
import { Chaptarr } from './chaptarr.ts';
import { originOf } from './net.ts';
import { Library } from './library.ts';
import { ListSync } from './listsync.ts';
import { Metadata, type MetadataUrls } from './metadata.ts';
import { People } from './people.ts';
import { normalizeUrl, Scraper } from './scraper.ts';
import { DEFAULT_URLS, services, type TrackerUrls } from './trackers.ts';
import { msg, requestLanguage, tr } from './i18n.ts';

export type AppOptions = {
  db: Db;
  version: string;
  /** The web build (dist/), or null for the API only. */
  webRoot?: string | null;
  /** Where artwork is kept (<data>/artwork). */
  dataDir: string;
  /** Library folders to add on the first start (MANHUAREADER_LIBRARY). */
  libraryPaths?: string[];
  /** Book and audiobook folders to add on the first start (MANHUAREADER_BOOKS). */
  bookPaths?: string[];
  /** Optional Chaptarr, until an admin saves it in Settings (CHAPTARR_URL, CHAPTARR_API_KEY). */
  chaptarrUrl?: string;
  chaptarrApiKey?: string;
  /** Stands in for fetch towards Chaptarr (tests). */
  chaptarrFetch?: typeof fetch;
  /** How often every library is scanned (ms); 0: only on demand. */
  scanEveryMs?: number;
  /** Optional ManhuaScraper, until an admin saves it in Settings (MANHUASCRAPER_URL, MANHUASCRAPER_API_KEY). */
  scraperUrl?: string;
  scraperApiKey?: string;
  /** AniList, MangaUpdates and MangaDex addresses for metadata (the tests stand in for them). */
  metadataUrls?: MetadataUrls;
  /** Gaps between metadata requests (ms); the tests use 0. */
  metadataGaps?: { anilist: number; mangaupdates: number; mangadex: number };
  /** Look metadata up in the background (off in most tests). */
  metadataBackground?: boolean;
  /** AniList and MyAnimeList addresses (the tests stand in for them). */
  trackerUrls?: TrackerUrls;
  /** How often every linked list is synced (ms); 0: never on its own. */
  listSyncEveryMs?: number;
  /** Wait before a change goes to the lists (ms). */
  listPushDelayMs?: number;
  /**
   * Folders an admin may add as libraries (MANHUAREADER_LIBRARY_ROOTS, "/library" in Docker): a
   * library must be one of them or inside one. Empty: any folder.
   */
  libraryRoots?: string[];
  /**
   * Where the container's mounts are listed (default /proc/self/mountinfo): mounted folders may be
   * added as libraries too, and Settings offers them (1.22.0). Tests point it at a file of their own.
   */
  mountInfo?: string;
  /** No console messages (the tests). */
  quiet?: boolean;
  /** Smaller copies of covers and pages (1.25.0, shrink.ts); off: every picture as it is. Default on. */
  shrink?: boolean;
  /** Make the covers' smaller copies ahead of time, after a start and a scan (off in the tests). */
  shrinkAhead?: boolean;
  /** Wait before startup cover pre-warming begins (ms, default 20_000; tests can lower it). */
  shrinkAheadDelayMs?: number;
  /** The most the smaller copies may take on the disk (MANHUAREADER_SHRUNK_MAX_MB); the least used go first. */
  shrunkBudgetBytes?: number;
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-MR-Codecs, Purpose',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  'Access-Control-Max-Age': '86400',
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
};

/** The token in the Authorization header, and the one in `?token=` (GET and HEAD only). */
function requestTokens(req: IncomingMessage, url: URL): { bearer: string | null; query: string | null } {
  const h = req.headers.authorization ?? '';
  const bearer = h.slice(0, 7).toLowerCase() === 'bearer ' ? h.slice(7).trim() || null : null;
  const query = req.method === 'GET' || req.method === 'HEAD' ? url.searchParams.get('token') || null : null;
  return { bearer, query };
}

/** Headers on every answer: no framing, no sniffing, no referrer, never in search engines. */
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** The API answers JSON and pictures: nothing in it may run or be framed. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * The web app (Expo's static export). React Native Web sets inline styles; pictures may come from
 * the list sites; everything else comes from this server.
 */
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const ROBOTS = 'User-agent: *\nDisallow: /\n';

export function createApp(opts: AppOptions) {
  const { db, version } = opts;
  let closed = false;
  const settings = new Settings(db);
  const accounts = new Accounts(db);
  const scraperConfig = () => ({
    url: settings.get('scraper_url') ?? normalizeUrl(opts.scraperUrl ?? ''),
    apiKey: settings.get('scraper_api_key') ?? (opts.scraperApiKey ?? '').trim(),
  });
  const scraper = new Scraper(scraperConfig);
  const router = new Router();
  const showAdultDefault = () => settings.get('show_adult_default') === '1';
  /** Whether readers' asks are added without an admin's yes, for those without a choice of their own (1.38.0). */
  const canDownloadDefault = () => settings.get('can_download_default') === '1';
  const wholeAuthor = () => settings.get('whole_author') === '1';
  const hides = (u: User) => hidesAdult(u, showAdultDefault());
  const metadataOn = () => settings.get('metadata') !== '0';
  const library = new Library({
    db,
    defaultPaths: opts.libraryPaths,
    onChange: (ids) => {
      metadata.schedule(2_000);
      if (opts.shrinkAhead && !closed) void coversAhead(ids);
      // new series get their credits; changed ones without metadata read their ComicInfo.xml again
      people.invalidate();
      people.backfill();
      people.index(ids.filter((id) => !metadata.hasData(id)));
      if (opts.scanEveryMs) void scraper.warmCalendar(Date.now(), true);
    },
  });
  if (!settings.get('book_libraries_seeded')) {
    for (const p of opts.bookPaths ?? []) if (p.trim()) library.addLibrary(p.trim(), false, 'books');
    settings.set('book_libraries_seeded', '1');
  }
  const chaptarrConfig = () => ({
    url: settings.get('chaptarr_url') ?? normalizeUrl(opts.chaptarrUrl ?? ''),
    apiKey: settings.get('chaptarr_api_key') ?? (opts.chaptarrApiKey ?? '').trim(),
  });
  const books: Books = new Books({
    db,
    onChange: () => {
      void chaptarr.sync();
      if (opts.scanEveryMs) void chaptarr.warmUpcoming(Date.now(), true);
    },
  });
  const chaptarr = new Chaptarr({ language: () => settings.get('book_language') ?? '', config: chaptarrConfig, books, dataDir: opts.dataDir, fetchImpl: opts.chaptarrFetch });
  const metadata = new Metadata({
    db,
    library,
    dataDir: opts.dataDir,
    urls: opts.metadataUrls,
    gaps: opts.metadataGaps,
    background: opts.metadataBackground,
    enabled: metadataOn,
  });
  const people = new People({ db, library, meta: metadata, dataDir: opts.dataDir, background: opts.metadataBackground });
  people.backfill();
  const shrinker = new Shrinker({ dataDir: opts.dataDir, enabled: opts.shrink ?? true, quiet: opts.quiet, budgetBytes: opts.shrunkBudgetBytes });
  const audioTranscoder = new AudioTranscoder(opts.dataDir);

  /** A cover, named so that the name changes when the cover does, and read asynchronously only when a copy is made (1.52.2). */
  async function coverSourceAsync(id: number): Promise<{ key: string; type: string; read: () => Promise<Buffer | null> } | null> {
    if (closed) return null;
    const stamp = await library.coverStampAsync(id);
    if (!stamp || closed) return null;
    const read = async () => {
      if (closed) return null;
      const c = await library.coverAsync(id);
      return c ? c.data : null;
    };
    return { key: stamp.key, type: imageType(stamp.name), read };
  }

  /** The smaller copies of these series' covers, made ahead of time so lists never wait for one. */
  async function coversAhead(ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i++) {
      if (closed || !shrinker.enabled || shrinker.pending >= MAX_LINE) return;
      // Yield every few series so large libraries never stall HTTP requests.
      if (i > 0 && i % 5 === 0) await new Promise((r) => setImmediate(r));
      if (closed || !shrinker.enabled || shrinker.pending >= MAX_LINE) return;
      const src = await coverSourceAsync(ids[i]);
      if (!src || closed || !shrinker.enabled) continue;
      for (const size of COVER_SIZES.split('') as CoverSize[]) {
        if (shrinker.pending >= MAX_LINE) return;
        shrinker.ahead(src.key, src.type, { width: COVER_WIDTH[size], quality: COVER_QUALITY, cover: true }, src.read);
      }
    }
  }
  const lists = new ListSync({ db, settings, library, services: services(opts.trackerUrls ?? DEFAULT_URLS), pushDelayMs: opts.listPushDelayMs });
  const timers: ReturnType<typeof setInterval>[] = [];
  const timeouts: ReturnType<typeof setTimeout>[] = [];
  if (opts.shrinkAhead) {
    // Wait for the initial scan to finish first (no HDD head contention) and read series ids directly from SQLite (no readBase rebuild).
    const t = setTimeout(() => {
      void (async () => {
        await library.idle();
        if (closed || !shrinker.enabled) return;
        await coversAhead(library.allSeriesIds());
      })();
    }, opts.shrinkAheadDelayMs ?? 20_000);
    t.unref?.();
    timeouts.push(t);
  }
  if (opts.listSyncEveryMs) timers.push(setInterval(() => void lists.syncAll(), opts.listSyncEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void library.scan(), opts.scanEveryMs));
  // books: the same quick look; Chaptarr's details once an hour (new books also ask right after their scan)
  if (opts.scanEveryMs) timers.push(setInterval(() => void books.scan(), opts.scanEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void chaptarr.sync(), 60 * 60_000));
  // keep the optional release calendars warm so opening the Calendar never waits for ManhuaScraper or Chaptarr
  if (opts.scanEveryMs) {
    const warmCalendars = () => {
      void scraper.warmCalendar();
      void chaptarr.warmUpcoming();
    };
    // (at once: somebody may open the Calendar right after a restart)
    const first = setTimeout(warmCalendars, 0);
    first.unref?.();
    timeouts.push(first);
    timers.push(setInterval(warmCalendars, 10 * 60_000));
  }
  // the smaller copies stay under their budget: a look a minute after a start, then every six hours
  if (opts.shrinkAhead) {
    const first = setTimeout(() => void shrinker.prune(), 60_000);
    first.unref?.();
    timeouts.push(first);
    timers.push(setInterval(() => void shrinker.prune(), 6 * 3600_000));
  }
  for (const t of timers) t.unref?.();
  // the book folders given at start (MANHUAREADER_BOOKS) are mounted for ManhuaReader too
  const rootList = (opts.libraryRoots ?? []).filter(Boolean);
  const libraryRoots = (rootList.length ? [...rootList, ...(opts.bookPaths ?? []).filter(Boolean)] : []).map((r) => resolve(r));

  /** Admin pages from outside the home network: 'two_factor' (with two-step sign-in, the default) or 'never'. */
  const adminRemote = () => (settings.get('admin_remote') === 'never' ? 'never' : 'two_factor');
  /** May this sign-in use admin pages from where it is? */
  const adminHere = (session: Session, home: boolean) => home || (adminRemote() === 'two_factor' && session.user.two_factor && session.two_factor);

  // ------------------------------------------------------------------ the API (routes/), in the order the router tries it

  const { setupCode } = accountRoutes(router, {
    db,
    version,
    quiet: opts.quiet,
    accounts,
    scraper,
    books,
    chaptarr,
    hides,
    showAdultDefault,
    adminHere,
    library,
  });

  adminRoutes(router, {
    db,
    settings,
    accounts,
    scraper,
    scraperConfig,
    chaptarr,
    chaptarrConfig,
    library,
    metadata,
    lists,
    showAdultDefault,
    canDownloadDefault,
    wholeAuthor,
    authorBooksWaiting: () => searches.waiting(),
    metadataOn,
    adminRemote,
    adminHere,
    libraryRoots,
  });

  libraryAdminRoutes(router, {
    db,
    settings,
    accounts,
    library,
    books,
    chaptarr,
    metadata,
    metadataOn,
    hides,
    libraryRoots,
    mountInfo: opts.mountInfo,
    dataDir: opts.dataDir,
    webRoot: opts.webRoot,
  });

  libraryRoutes(router, { db, library, metadata, people, hides });

  shelfRoutes(router, { db, library, lists, hides });

  const editions = new Editions(library, books, (id) => metadata.detail(id).authors);
  seriesRoutes(router, {
    db,
    editions,
    library,
    metadata,
    people,
    lists,
    scraper,
    shrinker,
    hides,
    coverSource: coverSourceAsync,
    metadataBackground: opts.metadataBackground,
  });

  const { searches } = requestRoutes(router, { db, settings, accounts, library, books, metadata, scraper, chaptarr, hides, canDownloadDefault, wholeAuthor });
  // books asked for that Chaptarr didn't find: other editions, then again every day (1.39.0)
  if (opts.scanEveryMs) {
    const t = setInterval(() => void searches.check().catch((e) => console.error(e)), 5 * 60_000);
    t.unref?.();
    timers.push(t);
  }

  const { picks } = forYouRoutes(router, { db, library, books, metadata, people, hides });

  homeRoutes(router, { db, library, books, metadata, hides, picks });

  listRoutes(router, { db, settings, accounts, library, lists, hides });

  chapterRoutes(router, { db, library, lists, shrinker, hides });

  bookRoutes(router, { db, books, library, editions, chaptarr, hides, audio: audioTranscoder });

  // ------------------------------------------------------------------ requests

  async function serveWeb(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok\n');
      return;
    }
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      res.end(req.method === 'HEAD' ? undefined : ROBOTS);
      return;
    }
    if (url.pathname === '/config.json') {
      // The web app is served by its own server: it talks to the address it was loaded from.
      return sendJson(res, 200, { server: '', same_origin: true });
    }
    const root = opts.webRoot ? resolve(opts.webRoot) : null;
    if (!root || !existsSync(join(root, 'index.html'))) return sendJson(res, 404, { detail: 'Not found' });
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return sendJson(res, 400, { detail: 'Bad path' });
    }
    let file = normalize(join(root, path));
    let fallback = false;
    if (!(file === root || file.startsWith(root + sep)) || !existsSync(file) || statSync(file).isDirectory()) {
      const html = `${file}.html`;
      if (file.startsWith(root + sep) && existsSync(html)) file = html;
      else {
        file = join(root, 'index.html');
        fallback = true;
      }
    }
    const immutable = !fallback && (path.startsWith('/_expo/') || path.startsWith('/assets/'));
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    const sent = await sendWholeFile(res, file, 200, {
      'Content-Type': type,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(type.startsWith('text/html') ? { 'Content-Security-Policy': WEB_CSP } : {}),
    });
    if (!sent) sendJson(res, 404, { detail: 'Not found' });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { detail: 'Bad address' });
    }
    const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
    const origin = originOf(req);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    if (origin.https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (!api) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { detail: 'Method not allowed' });
      try {
        return await serveWeb(req, res, url);
      } catch (e) {
        if (!res.headersSent) sendJson(res, 500, { detail: 'Something went wrong on the ManhuaReader server' });
        else res.destroy();
        console.error(e);
        return;
      }
    }
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    res.setHeader('Content-Security-Policy', API_CSP);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      const found = router.match(req.method ?? 'GET', url.pathname);
      if (!found) throw new HttpError(404, msg('Not found'));
      if ('allowed' in found) throw new HttpError(405, 'Method not allowed', { Allow: found.allowed.join(', ') });
      const access = found.route.access;
      const { bearer, query } = requestTokens(req, url);
      // ?token= only counts on picture and file routes: a picture token, or (old apps, home network only) the sign-in itself.
      const token = bearer ?? (access === 'media' ? query : null);
      const ctx = { req, res, url, params: found.params, token, ip: origin.ip, origin } as Ctx;
      if (access !== 'open') {
        let session: Session | null = null;
        if (bearer) session = accounts.session(bearer, origin.ip);
        else if (access === 'media' && query) {
          if (Accounts.isMediaToken(query)) session = accounts.mediaSession(query);
          else if (origin.home) session = accounts.session(query, origin.ip);
        }
        if (!session) throw new HttpError(401, accounts.count() ? msg('Sign in first') : msg('Create the first account first'));
        if (access === 'admin') {
          if (session.user.role !== 'admin') throw new HttpError(403, msg('Only admins can do that'));
          if (!adminHere(session, origin.home))
            throw new HttpError(
              403,
              adminRemote() === 'never'
                ? msg('Admin pages only work from your home network.')
                : msg('Admin pages from outside your home network need two-step sign-in: turn it on in Settings › Account on this device, or sign in again with a code.'),
              {},
              { admin_needs: adminRemote() === 'never' ? 'home' : 'two_factor' },
            );
        }
        ctx.user = session.user;
        ctx.session = session;
      }
      const out = await found.route.handler(ctx);
      if (out === HANDLED) return;
      sendJson(res, res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out);
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (e instanceof HttpError) return sendJson(res, e.status, { detail: e.text(req), ...e.extra }, e.headers);
      console.error(e);
      sendJson(res, 500, { detail: tr(requestLanguage(req), 'Something went wrong on the ManhuaReader server') });
    }
  }

  function close(): void {
    closed = true;
    for (const t of timeouts) clearTimeout(t);
    for (const t of timers) clearInterval(t);
    lists.stop();
    metadata.stop();
    people.stop();
    void shrinker.close();
  }

  return { handle, accounts, settings, scraper, library, books, chaptarr, metadata, people, db, lists, shrinker, searches, close, setupCode };
}
