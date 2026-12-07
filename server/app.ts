/**
 * ManhuaReader's server: accounts, sign-in, reading progress, each account's library and 18+
 * choices, plus the web app. Series, chapters and pages come from the library folders it reads
 * itself (library.ts), with metadata it looks up itself (metadata.ts). ManhuaScraper is optional
 * (scraper.ts): requests, missing chapters and release dates when an admin connects it.
 *
 * Everything the apps call is under /api (see docs/server.md). Anything else is the web app.
 */
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { Accounts, hidesAdult, maySeeAdult, MIN_PASSWORD, publicUser, type User } from './auth.ts';
import { type Db, nowIso, Settings } from './db.ts';
import { bool, type Ctx, HANDLED, HttpError, int, readJson, Router, sendJson, str } from './http.ts';
import { imageType } from './images.ts';
import { bookRoutes } from './bookroutes.ts';
import { Books } from './books.ts';
import { Chaptarr } from './chaptarr.ts';
import { Library, LIBRARY_KINDS, type LibraryKind, type Series } from './library.ts';
import { ListSync } from './listsync.ts';
import { Metadata, type MetadataUrls } from './metadata.ts';
import { brief, card, finishedSince, markRead, progressJson, progressMap, saveProgress, shelfIds } from './reading.ts';
import { normalizeUrl, Scraper } from './scraper.ts';
import { DEFAULT_URLS, services, SERVICES, STATUSES, type ServiceKey, type Status, type TrackerUrls } from './trackers.ts';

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
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range',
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

function requestToken(req: IncomingMessage, url: URL): string | null {
  const h = req.headers.authorization ?? '';
  if (h.slice(0, 7).toLowerCase() === 'bearer ') return h.slice(7).trim() || null;
  if (req.method === 'GET' || req.method === 'HEAD') return url.searchParams.get('token') || null;
  return null;
}

function deviceName(req: IncomingMessage, given: unknown): string | null {
  if (typeof given === 'string' && given.trim()) return given.trim();
  return (req.headers['user-agent'] ?? '').slice(0, 100) || null;
}

export function createApp(opts: AppOptions) {
  const { db, version } = opts;
  const settings = new Settings(db);
  const accounts = new Accounts(db);
  const scraperConfig = () => ({
    url: settings.get('scraper_url') ?? normalizeUrl(opts.scraperUrl ?? ''),
    apiKey: settings.get('scraper_api_key') ?? (opts.scraperApiKey ?? '').trim(),
  });
  const scraper = new Scraper(scraperConfig);
  const router = new Router();
  const showAdultDefault = () => settings.get('show_adult_default') === '1';
  const hides = (u: User) => hidesAdult(u, showAdultDefault());
  const metadataOn = () => settings.get('metadata') !== '0';
  const library = new Library({ db, defaultPaths: opts.libraryPaths, onChange: () => metadata.schedule(2_000) });
  if (!settings.get('book_libraries_seeded')) {
    for (const p of opts.bookPaths ?? []) if (p.trim()) library.addLibrary(p.trim(), false, 'books');
    settings.set('book_libraries_seeded', '1');
  }
  const chaptarrConfig = () => ({
    url: settings.get('chaptarr_url') ?? normalizeUrl(opts.chaptarrUrl ?? ''),
    apiKey: settings.get('chaptarr_api_key') ?? (opts.chaptarrApiKey ?? '').trim(),
  });
  const books: Books = new Books({ db, onChange: () => void chaptarr.sync() });
  const chaptarr = new Chaptarr({ config: chaptarrConfig, books, dataDir: opts.dataDir, fetchImpl: opts.chaptarrFetch });
  const metadata = new Metadata({
    db,
    library,
    dataDir: opts.dataDir,
    urls: opts.metadataUrls,
    gaps: opts.metadataGaps,
    background: opts.metadataBackground,
    enabled: metadataOn,
  });
  const lists = new ListSync({ db, settings, library, services: services(opts.trackerUrls ?? DEFAULT_URLS), pushDelayMs: opts.listPushDelayMs });
  const timers: ReturnType<typeof setInterval>[] = [];
  if (opts.listSyncEveryMs) timers.push(setInterval(() => void lists.syncAll(), opts.listSyncEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void library.scan(), opts.scanEveryMs));
  // books: the same quick look; Chaptarr's details once an hour (new books also ask right after their scan)
  if (opts.scanEveryMs) timers.push(setInterval(() => void books.scan(), opts.scanEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void chaptarr.sync(), 60 * 60_000));
  for (const t of timers) t.unref?.();
  /** The secret ManhuaScraper's download webhook sends (Settings › Library). */
  function hookSecret(): string {
    let s = settings.get('library_hook_secret');
    if (!s) {
      s = randomBytes(24).toString('base64url');
      settings.set('library_hook_secret', s);
    }
    return s;
  }

  // ------------------------------------------------------------------ server, setup, sign-in

  router.get('/api/server', 'open', async (ctx) => {
    const user = accounts.sessionUser(ctx.token);
    return { app: 'ManhuaReader', version, setup_required: accounts.count() === 0, authenticated: !!user, min_password: MIN_PASSWORD };
  });

  router.post('/api/setup', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    if (accounts.count()) throw new HttpError(409, 'There are accounts already. Sign in instead.');
    const user = await accounts.create({ username: body.username, password: body.password, role: 'admin', allow_adult: true });
    if (accounts.count() > 1) {
      accounts.remove(user.id); // two first admins at once: keep the other
      throw new HttpError(409, 'There are accounts already. Sign in instead.');
    }
    const s = accounts.startSession(user, deviceName(ctx.req, body.device));
    return { token: s.token, expires_at: s.expires_at, user: publicUser(user), version };
  });

  router.post('/api/login', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    const wait = accounts.lockedOut(ctx.ip);
    if (wait) {
      const s = Math.ceil(wait / 1000);
      throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.max(1, Math.round(s / 60))} minute(s).`, { 'Retry-After': String(s) });
    }
    if (!accounts.count()) throw new HttpError(409, 'Create the first account first.');
    const user = await accounts.verify(String(body.username ?? ''), String(body.password ?? ''));
    if (!user) {
      accounts.failed(ctx.ip);
      throw new HttpError(401, 'Wrong user name or password');
    }
    accounts.succeeded(ctx.ip);
    const s = accounts.startSession(user, deviceName(ctx.req, body.device));
    return { token: s.token, expires_at: s.expires_at, username: user.username, user_id: user.id, role: user.role, version };
  });

  router.post('/api/logout', 'user', (ctx) => {
    accounts.endSession(ctx.token);
    return { ok: true };
  });

  const meJson = (u: User) => ({
    ...publicUser(u),
    version,
    show_adult: !hides(u),
    show_adult_choice: u.show_adult,
    server_shows_adult: showAdultDefault(),
    can_change_password: true,
    /** ManhuaScraper is connected: requests and the release calendar are there. */
    scraper: scraper.configured,
    /** How many books and audiobooks this account can see (0 and 0: the apps hide Books). */
    books: bookCounts(u),
    /** Chaptarr is connected: upcoming books on the Calendar. */
    chaptarr: chaptarr.configured,
  });
  function bookCounts(u: User) {
    const list = books.all().filter((b) => !(b.adult && hides(u)));
    return { ebooks: list.filter((b) => b.kind === 'ebook').length, audiobooks: list.filter((b) => b.kind === 'audiobook').length };
  }

  router.get('/api/me', 'user', (ctx) => meJson(ctx.user));

  router.put('/api/me', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    let u = ctx.user;
    const out: Record<string, unknown> = {};
    const show = bool(body.show_adult, 'show_adult');
    if (body.reset_show_adult === true || show !== undefined) {
      if (show && !maySeeAdult(u)) throw new HttpError(403, 'An admin has not allowed 18+ series for this account');
      u = await accounts.update(u.id, { show_adult: body.reset_show_adult === true ? null : show });
    }
    const username = str(body.username, 'username', { optional: true });
    const password = str(body.password, 'password', { optional: true });
    if (username || password) {
      const ok = await accounts.verify(u.username, String(body.current_password ?? ''));
      if (!ok) throw new HttpError(400, 'The current password is wrong');
      u = await accounts.update(u.id, { username: username || undefined, password: password || undefined });
      if (password) {
        accounts.endSessions(u.id); // every device, this one too: it gets a new token
        const s = accounts.startSession(u, deviceName(ctx.req, body.device));
        out.token = s.token;
      }
    }
    return { ...meJson(u), ...out };
  });

  // ------------------------------------------------------------------ admin: accounts and server settings

  const userJson = (u: User, me: User) => ({ ...publicUser(u), you: u.id === me.id, ...readingStats(u.id), devices: accounts.sessionCount(u.id) });
  function readingStats(userId: number) {
    const r = db.prepare('SELECT SUM(completed) AS done, MAX(updated_at) AS last FROM progress WHERE user_id = ?').get(userId) as {
      done: number | null;
      last: string | null;
    };
    return { chapters_read: Number(r.done ?? 0), last_read_at: r.last };
  }

  router.get('/api/users', 'admin', (ctx) => accounts.all().map((u) => userJson(u, ctx.user)));

  router.post('/api/users', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const role = body.role === undefined ? 'reader' : body.role;
    if (role !== 'admin' && role !== 'reader') throw new HttpError(400, `Unknown role: ${String(role)}`);
    const u = await accounts.create({ username: body.username, password: body.password, role, allow_adult: bool(body.allow_adult, 'allow_adult') ?? false });
    ctx.res.statusCode = 201;
    return userJson(u, ctx.user);
  });

  router.put('/api/users/:id', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const u = await accounts.update(id, { username: body.username, password: body.password, role: body.role, allow_adult: body.allow_adult });
    if (body.password) accounts.endSessions(id, id === ctx.user.id ? ctx.token : null);
    return userJson(u, ctx.user);
  });

  router.post('/api/users/:id/logout', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!accounts.get(id)) throw new HttpError(404, 'No such user');
    accounts.endSessions(id, id === ctx.user.id ? ctx.token : null);
    return { ok: true };
  });

  router.delete('/api/users/:id', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (id === ctx.user.id) throw new HttpError(400, "You can't remove yourself");
    accounts.remove(id); // their progress, library and sign-ins go with them
    return { ok: true };
  });

  /** The address the list sites send readers back to: Settings' public address, or the one this request came to. */
  function publicBase(req: IncomingMessage | null): string {
    const set = settings.get('public_url');
    if (set) return set;
    if (!req) return '';
    const fwd = (h: string) =>
      String(req.headers[h] ?? '')
        .split(',')[0]
        .trim();
    const proto = fwd('x-forwarded-proto') || 'http';
    const host = fwd('x-forwarded-host') || req.headers.host || 'localhost';
    return `${proto}://${host}`;
  }
  const redirectUrl = (req: IncomingMessage | null, k: ServiceKey) => `${publicBase(req)}/api/lists/${k}/callback`;

  /** A redirect URL as registered on a list site: kept as typed, it only has to be a whole web address. */
  function redirectSetting(input: string): string {
    const v = input.trim();
    let url: URL | null = null;
    try {
      url = new URL(v);
    } catch {
      // checked below
    }
    if (!url || !/^https?:$/.test(url.protocol) || !url.host || !/^https?:\/\//i.test(v))
      throw new HttpError(400, `"${v}" isn't a whole web address. Copy it from the site, like http://10.10.10.47:8788/api/lists/mal/callback.`);
    return v;
  }

  function settingsJson(req: IncomingMessage | null = null) {
    const c = scraperConfig();
    return {
      scraper_url: c.url,
      scraper_api_key_set: !!c.apiKey,
      scraper_api_key_hint: c.apiKey ? `…${c.apiKey.slice(-4)}` : null,
      show_adult_default: showAdultDefault(),
      metadata: metadataOn(),
      libraries: library.libraries(),
      chaptarr_url: chaptarrConfig().url,
      chaptarr_api_key_set: !!chaptarrConfig().apiKey,
      chaptarr_api_key_hint: chaptarrConfig().apiKey ? `…${chaptarrConfig().apiKey.slice(-4)}` : null,
      library_hook: { url: `${publicBase(req)}/api/library/changed`, secret: hookSecret() },
      public_url: settings.get('public_url') ?? '',
      lists: Object.fromEntries(
        SERVICES.map((k) => {
          const secret = settings.get(`${k}_client_secret`) ?? '';
          const callback = redirectUrl(req, k);
          return [
            k,
            {
              client_id: settings.get(`${k}_client_id`) ?? '',
              client_secret_set: !!secret,
              ready: !!lists.client(k),
              // What goes to the site: the address registered there when the admin saved one, else this server's callback.
              redirect_url: lists.redirect(k, callback),
              registered_url: lists.registered(k),
              callback_url: callback,
              pin_url: lists.services[k].pinUrl,
              paste: lists.pasteMode(k),
            },
          ];
        }),
      ),
    };
  }

  router.get('/api/settings', 'admin', (ctx) => settingsJson(ctx.req));

  router.put('/api/settings', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const url = str(body.scraper_url, 'scraper_url', { optional: true });
    if (url !== undefined) settings.set('scraper_url', normalizeUrl(url));
    const key = str(body.scraper_api_key, 'scraper_api_key', { optional: true });
    if (key !== undefined && key.trim()) settings.set('scraper_api_key', key.trim());
    const show = bool(body.show_adult_default, 'show_adult_default');
    if (show !== undefined) settings.set('show_adult_default', show ? '1' : '0');
    const meta = bool(body.metadata, 'metadata');
    if (meta !== undefined) {
      settings.set('metadata', meta ? '1' : '0');
      if (meta) metadata.schedule(0);
    }
    if (url !== undefined || key !== undefined) scraper.forget();
    const curl = str(body.chaptarr_url, 'chaptarr_url', { optional: true });
    if (curl !== undefined) settings.set('chaptarr_url', normalizeUrl(curl));
    const ckey = str(body.chaptarr_api_key, 'chaptarr_api_key', { optional: true });
    if (ckey !== undefined && ckey.trim()) settings.set('chaptarr_api_key', ckey.trim());
    if (curl !== undefined && !curl.trim()) settings.set('chaptarr_api_key', null);
    if ((curl !== undefined && curl.trim()) || (ckey !== undefined && ckey.trim())) void chaptarr.sync();
    const pub = str(body.public_url, 'public_url', { optional: true });
    if (pub !== undefined) settings.set('public_url', pub.trim() ? normalizeUrl(pub) : null);
    for (const k of SERVICES) {
      const id = str(body[`${k}_client_id`], `${k}_client_id`, { optional: true });
      if (id !== undefined) settings.set(`${k}_client_id`, id.trim() || null);
      const secret = str(body[`${k}_client_secret`], `${k}_client_secret`, { optional: true });
      if (secret !== undefined && secret.trim()) settings.set(`${k}_client_secret`, secret.trim());
      if (body[`${k}_client_secret`] === '' && id !== undefined && !id.trim()) settings.set(`${k}_client_secret`, null);
      const reg = str(body[`${k}_redirect_url`], `${k}_redirect_url`, { optional: true });
      if (reg !== undefined) settings.set(`${k}_redirect_url`, reg.trim() ? redirectSetting(reg) : null);
    }
    return settingsJson(ctx.req);
  });

  router.post('/api/settings/test', 'admin', async () => {
    scraper.forget();
    const info = await scraper.test();
    return { ok: true, app: info.app, version: info.version };
  });

  router.post('/api/settings/chaptarr/test', 'admin', async () => {
    const info = await chaptarr.test();
    void chaptarr.sync();
    return { ok: true, app: info.app, version: info.version };
  });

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

  router.post('/api/admin/libraries', 'admin', async (ctx) => {
    const body = await readJson(ctx.req);
    const path = str(body.path, 'path') ?? '';
    const kind = (str(body.kind, 'kind', { optional: true }) ?? 'comics') as LibraryKind;
    if (!LIBRARY_KINDS.includes(kind)) throw new HttpError(400, 'kind is comics or books');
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
    library.removeLibrary(int(ctx.params.id, 'id'));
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
    // Bearer <secret>, or HTTP Basic with the secret as the password (what Chaptarr's and Readarr's webhooks send)
    const auth = String(ctx.req.headers.authorization ?? '');
    const basic = /^basic\s+(.+)$/i.exec(auth);
    const basicPass = basic ? Buffer.from(basic[1], 'base64').toString('utf8').split(':').slice(1).join(':') : null;
    const given = ctx.token ?? basicPass ?? ctx.url.searchParams.get('secret');
    if (!given || given !== hookSecret()) throw new HttpError(401, 'Wrong or missing secret (Settings › Library shows it)');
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

  // ------------------------------------------------------------------ matches (admin)

  router.get('/api/admin/matches', 'admin', () => metadata.unmatched());

  router.get('/api/series/:id/match', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const s = library.seriesById(id);
    if (!s) throw new HttpError(404, 'Series not found');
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
    if (!library.seriesById(id)) throw new HttpError(404, 'Series not found');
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

  router.put('/api/series/:id/adult', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!library.seriesById(id)) throw new HttpError(404, 'Series not found');
    const body = await readJson(ctx.req);
    const v = body.adult === null ? null : bool(body.adult, 'adult');
    metadata.setAdult(id, v ?? null);
    library.touch();
    return { series_id: id, adult: library.seriesById(id)!.adult, override: v ?? null };
  });

  // ------------------------------------------------------------------ the library

  /** Series this user may see, with or without chapters. */
  function visibleSeries(user: User): Series[] {
    const all = library.allSeries();
    return hides(user) ? all.filter((s) => !s.adult) : all;
  }

  function seriesOr404(user: User, id: number): Series {
    const s = library.seriesById(id);
    if (!s || (s.adult && hides(user))) throw new HttpError(404, 'Series not found');
    return s;
  }

  function sendBytes(ctx: Ctx, data: Buffer, type: string, cache: string, etag?: string): typeof HANDLED {
    if (etag && ctx.req.headers['if-none-match'] === etag) {
      ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      ctx.res.end();
      return HANDLED;
    }
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': cache, ...(etag ? { ETag: etag } : {}) });
    ctx.res.end(ctx.req.method === 'HEAD' ? undefined : data);
    return HANDLED;
  }

  router.get('/api/library', 'user', async (ctx) => {
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const all = ctx.url.searchParams.get('all') === 'true';
    const series = visibleSeries(ctx.user);
    const progress = progressMap(db, ctx.user.id);
    const shelf = shelfIds(db, ctx.user.id);
    const pick = scope === 'mine' ? series.filter((s) => shelf.has(s.id)) : series.filter((s) => all || s.chapter_list.length);
    return pick.map((s) => card(s, progress, shelf));
  });

  router.put('/api/shelf/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at) VALUES (?, ?, ?)').run(ctx.user.id, id, new Date().toISOString());
    const row = db.prepare('SELECT added_at FROM shelf WHERE user_id = ? AND series_id = ?').get(ctx.user.id, id) as { added_at: string };
    lists.schedule(ctx.user.id, id, true);
    return { series_id: id, in_library: true, added_at: row.added_at };
  });

  router.delete('/api/shelf/:id', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    db.prepare('DELETE FROM shelf WHERE user_id = ? AND series_id = ?').run(ctx.user.id, id);
    return { series_id: id, in_library: false, added_at: null };
  });

  router.get('/api/continue', 'user', async (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 100, fallback: 20 });
    const recent = db
      .prepare('SELECT series_id, MAX(updated_at) AS at FROM progress WHERE user_id = ? GROUP BY series_id ORDER BY at DESC')
      .all(ctx.user.id) as { series_id: number }[];
    const byId = new Map(visibleSeries(ctx.user).map((s) => [s.id, s]));
    const progress = progressMap(db, ctx.user.id);
    const shelf = shelfIds(db, ctx.user.id);
    const out = [];
    for (const { series_id } of recent) {
      const s = byId.get(series_id);
      if (!s) continue;
      const c = card(s, progress, shelf);
      if (c.next) out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  });

  // Chapters read to their end since a moment (at most 35 days back): the app groups them by its own days.
  router.get('/api/week', 'user', (ctx) => {
    const raw = ctx.url.searchParams.get('since');
    const floor = Date.now() - 35 * 86_400_000;
    const at = raw ? Date.parse(raw) : Date.now() - 7 * 86_400_000;
    if (Number.isNaN(at)) throw new HttpError(400, 'since is an ISO date and time');
    const since = new Date(Math.max(at, floor)).toISOString();
    return { since, read: finishedSince(db, ctx.user.id, since) };
  });

  router.get('/api/updates', 'user', async (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 200, fallback: 50 });
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const shelf = shelfIds(db, ctx.user.id);
    if (scope === 'mine' && !shelf.size) return [];
    const hide = hides(ctx.user);
    // per_series: the newest chapter of each series instead of every chapter (Home's rows)
    const perSeries = ctx.url.searchParams.get('per_series') === 'true';
    const ids = scope === 'mine' ? [...shelf] : undefined;
    const want = hide ? Math.min(500, limit * 3) : limit;
    const ups = perSeries ? library.latestPerSeries(want, ids) : library.updates(want, ids);
    const shown = ups.filter((u) => !(hide && u.adult)).slice(0, limit);
    const progress = progressMap(db, ctx.user.id, [...new Set(shown.map((u) => u.series_id))]);
    return shown.map((u) => ({
      ...brief(u, progress)!,
      series_id: u.series_id,
      series_title: u.series_title,
      cover: u.cover,
      poster: u.poster,
      downloaded_at: u.downloaded_at,
      in_library: shelf.has(u.series_id),
    }));
  });

  // The agenda's past: what arrived, a day at a time, one entry per series a day, paged back with `before`.
  router.get('/api/releases', 'user', async (ctx) => {
    const q = ctx.url.searchParams;
    const days = int(q.get('days'), 'days', { min: 1, max: 60, fallback: 14 });
    const tz = int(q.get('tz'), 'tz', { min: -840, max: 840, fallback: 0 });
    const before = q.get('before') ?? new Date(Date.now() + tz * 60_000 + 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) throw new HttpError(400, 'before is a date like 2026-12-06');
    const scope = q.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const shelf = shelfIds(db, ctx.user.id);
    if (scope === 'mine' && !shelf.size) return { days: [], more: false, before: null };
    const hide = hides(ctx.user);
    const found = library.releases(before, days, tz, scope === 'mine' ? [...shelf] : undefined);
    const progress = progressMap(db, ctx.user.id, [...new Set(found.days.flatMap((d) => d.items.map((g) => g.series.id)))]);
    const out = found.days
      .map((d) => ({
        day: d.day,
        items: d.items
          .filter((g) => !(hide && g.series.adult))
          .map((g) => ({
            series_id: g.series.id,
            series_title: g.series.title,
            cover: g.series.cover,
            poster: g.series.poster,
            adult: !!g.series.adult,
            in_library: shelf.has(g.series.id),
            at: g.at,
            count: g.chapters.length,
            first: brief(g.chapters[0], progress),
            last: brief(g.chapters[g.chapters.length - 1], progress),
            unread: g.chapters.filter((c) => !progress.get(c.id)?.completed).length,
          })),
      }))
      .filter((d) => d.items.length);
    const oldest = found.days.length ? found.days[found.days.length - 1].day : null;
    return { days: out, more: found.more, before: found.more ? oldest : null };
  });

  router.get('/api/series/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const s = seriesOr404(ctx.user, id);
    metadata.want(id);
    const hide = hides(ctx.user);
    const progress = progressMap(db, ctx.user.id, [id]);
    const shelf = shelfIds(db, ctx.user.id);
    const d = metadata.detail(id);
    const adultIds = new Set(
      library
        .allSeries()
        .filter((x) => x.adult)
        .map((x) => x.id),
    );
    return {
      ...d,
      ...card(s, progress, shelf),
      total_chapters: Math.max(s.chapter_list.length, s.latest_chapter ? Math.floor(s.latest_chapter) : 0),
      my_rating: lists.rating(ctx.user.id, id),
      tags: d.tags.filter((t) => !(hide && t.adult)).map(({ adult: _a, ...t }) => t),
      relations: d.relations.filter((r) => !(hide && (r.adult || (r.series_id !== null && adultIds.has(r.series_id))))).map(({ adult: _a, ...r }) => r),
      chapter_list: s.chapter_list.map((c) => ({ ...brief(c, progress)!, pages: c.pages, published_at: c.published_at })),
    };
  });

  router.get('/api/series/:id/cover', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const c = library.cover(id);
    if (!c) throw new HttpError(404, 'No cover yet');
    const cache = 'private, max-age=3600';
    if ('path' in c) {
      const st = statSync(c.path);
      const etag = `"c${id}-${st.size}-${Math.floor(st.mtimeMs)}"`;
      if (ctx.req.headers['if-none-match'] === etag) return sendBytes(ctx, Buffer.alloc(0), imageType(c.name), cache, etag);
      ctx.res.writeHead(200, { 'Content-Type': imageType(c.name), 'Content-Length': st.size, 'Cache-Control': cache, ETag: etag });
      if (ctx.req.method === 'HEAD') ctx.res.end();
      else createReadStream(c.path).pipe(ctx.res);
      return HANDLED;
    }
    return sendBytes(ctx, c.data, imageType(c.name), cache);
  });

  router.get('/api/series/:id/art/:name', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!/^(banner|poster|(character|staff|relation)-\d{1,3})$/.test(ctx.params.name)) throw new HttpError(404, 'No such picture');
    seriesOr404(ctx.user, id);
    const img = await metadata.image(id, ctx.params.name);
    if (!img) throw new HttpError(404, 'No such picture');
    return sendBytes(ctx, img.data, img.type, 'private, max-age=2592000, immutable');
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

  // ------------------------------------------------------------------ requests and the release calendar (ManhuaScraper, optional)

  type RequestRow = {
    id: number;
    user_id: number;
    indexer: string;
    indexer_id: string;
    title: string;
    cover: string | null;
    year: string | null;
    type: string | null;
    status: string;
    note: string | null;
    scraper_series_id: number | null;
    created_at: string;
    decided_by: number | null;
    decided_at: string | null;
    adult: number;
  };

  /** Library series by their MangaUpdates id, and by ManhuaScraper's id (from manhua.json). */
  function libraryLookups() {
    const byMu = new Map<string, number>();
    for (const x of library.seriesIds()) if (x.ids.mangaupdates) byMu.set(String(x.ids.mangaupdates), x.id);
    const byScraper = new Map<number, number>();
    for (const x of library.allSeries()) {
      const sid = library.seriesFiles(x.id)?.sidecar?.scraper?.series_id;
      if (typeof sid === 'number') byScraper.set(sid, x.id);
    }
    return { byMu, byScraper };
  }

  function requestJson(r: RequestRow, user: User, byMu: Map<string, number>, names: Map<number, string>) {
    const sid = r.indexer === 'mangaupdates' ? (byMu.get(r.indexer_id) ?? null) : null;
    const s = sid !== null ? library.seriesById(sid) : null;
    return {
      id: r.id,
      indexer: r.indexer,
      indexer_id: r.indexer_id,
      title: r.title,
      cover: r.cover,
      year: r.year,
      type: r.type,
      adult: !!r.adult,
      status: s && s.chapter_list.length ? 'available' : r.status,
      note: r.note,
      series_id: s && !(s.adult && hides(user)) ? s.id : null,
      requested_by: names.get(r.user_id) ?? null,
      mine: r.user_id === user.id,
      created_at: r.created_at,
      decided_at: r.decided_at,
    };
  }

  function requestsFor(user: User, only?: number) {
    const rows = (
      only !== undefined
        ? db.prepare('SELECT * FROM requests WHERE id = ?').all(only)
        : user.role === 'admin'
          ? db.prepare('SELECT * FROM requests ORDER BY created_at DESC, id DESC').all()
          : db.prepare('SELECT * FROM requests WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(user.id)
    ) as RequestRow[];
    const names = new Map(accounts.all().map((u) => [u.id, u.username]));
    const { byMu } = libraryLookups();
    return rows.filter((r) => !(r.adult && hides(user) && r.user_id !== user.id)).map((r) => requestJson(r, user, byMu, names));
  }

  async function approve(r: RequestRow, by: User): Promise<void> {
    const added = await scraper.addSeries(r.indexer as 'mangaupdates' | 'mangadex', r.indexer_id);
    db.prepare("UPDATE requests SET status = 'approved', scraper_series_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(
      added.id,
      by.id,
      nowIso(),
      r.id,
    );
  }

  /** Search MangaUpdates for something to request; says what is in the library or asked for already. */
  router.get('/api/discover', 'user', async (ctx) => {
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) throw new HttpError(400, 'Type at least two letters');
    let found: Awaited<ReturnType<typeof metadata.search>>;
    try {
      found = (await metadata.search(q)).filter((c) => c.site === 'mangaupdates');
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
    const hide = hides(ctx.user);
    const { byMu } = libraryLookups();
    const asked = new Map((db.prepare("SELECT * FROM requests WHERE indexer = 'mangaupdates'").all() as RequestRow[]).map((r) => [r.indexer_id, r]));
    return found
      .filter((c) => !(hide && c.adult))
      .map((c) => {
        const sid = byMu.get(String(c.id)) ?? null;
        const s = sid !== null ? library.seriesById(sid) : null;
        const req = asked.get(String(c.id));
        return {
          indexer: 'mangaupdates',
          indexer_id: String(c.id),
          title: c.title,
          alt_titles: c.alt_titles,
          year: c.year,
          type: c.type,
          cover: c.cover,
          adult: c.adult,
          url: c.url,
          series_id: s && !(s.adult && hide) ? s.id : null,
          request: req ? { id: req.id, status: req.status, mine: req.user_id === ctx.user.id } : null,
        };
      });
  });

  router.get('/api/requests', 'user', (ctx) => ({ connected: scraper.configured, requests: requestsFor(ctx.user) }));

  router.post('/api/requests', 'user', async (ctx) => {
    if (!scraper.configured) throw new HttpError(503, 'Requests need ManhuaScraper. An admin can connect it in Settings.');
    const body = await readJson(ctx.req);
    const indexer = body.indexer === undefined ? 'mangaupdates' : str(body.indexer, 'indexer');
    if (indexer !== 'mangaupdates' && indexer !== 'mangadex') throw new HttpError(400, 'indexer is mangaupdates or mangadex');
    const indexerId = String(body.indexer_id ?? '').trim();
    if (!/^[\w-]{1,64}$/.test(indexerId)) throw new HttpError(400, 'indexer_id is missing');
    const title = (str(body.title, 'title') ?? '').trim().slice(0, 300);
    if (!title) throw new HttpError(400, 'title is missing');
    const adult = bool(body.adult, 'adult') ?? false;
    if (adult && !maySeeAdult(ctx.user)) throw new HttpError(403, 'This account can not ask for 18+ series');
    const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const old = db.prepare('SELECT * FROM requests WHERE indexer = ? AND indexer_id = ?').get(indexer, indexerId) as RequestRow | undefined;
    if (old && old.status !== 'denied') {
      throw new HttpError(409, old.status === 'approved' ? 'This series was added already' : 'Someone asked for this series already');
    }
    if (old) db.prepare('DELETE FROM requests WHERE id = ?').run(old.id); // asked again after a no
    const res = db
      .prepare('INSERT INTO requests (user_id, indexer, indexer_id, title, cover, year, type, note, adult, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        ctx.user.id,
        indexer,
        indexerId,
        title,
        text(body.cover, 1000),
        text(body.year, 10),
        text(body.type, 40),
        text(body.note, 500),
        adult ? 1 : 0,
        nowIso(),
      );
    const id = Number(res.lastInsertRowid);
    if (ctx.user.role === 'admin') {
      // An admin's own request needs nobody's yes.
      try {
        await approve(db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestRow, ctx.user);
      } catch (e) {
        db.prepare('DELETE FROM requests WHERE id = ?').run(id);
        throw e;
      }
    }
    ctx.res.statusCode = 201;
    return requestsFor(ctx.user, id)[0];
  });

  router.put('/api/requests/:id', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestRow | undefined;
    if (!r) throw new HttpError(404, 'Request not found');
    const body = await readJson(ctx.req);
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : undefined;
    if (body.status === 'approved') {
      if (r.status !== 'approved') await approve(r, ctx.user);
    } else if (body.status === 'denied') {
      db.prepare("UPDATE requests SET status = 'denied', decided_by = ?, decided_at = ? WHERE id = ?").run(ctx.user.id, nowIso(), id);
    } else if (body.status !== undefined) throw new HttpError(400, 'status is approved or denied');
    if (note !== undefined) db.prepare('UPDATE requests SET note = ? WHERE id = ?').run(note, id);
    return requestsFor(ctx.user, id)[0];
  });

  router.delete('/api/requests/:id', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestRow | undefined;
    if (!r || (r.user_id !== ctx.user.id && ctx.user.role !== 'admin')) throw new HttpError(404, 'Request not found');
    if (r.status === 'approved' && ctx.user.role !== 'admin') throw new HttpError(400, 'It was added already');
    db.prepare('DELETE FROM requests WHERE id = ?').run(id);
    return { ok: true };
  });

  /** ManhuaScraper's release calendar, linked to the series here; 18+ (or unknown) series left out for those who hide 18+. */
  router.get('/api/calendar', 'user', async (ctx) => {
    if (!scraper.configured) return { connected: false, entries: [], watch: [] };
    // scope=mine: only series on the reader's shelf
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const shelf = scope === 'mine' ? shelfIds(db, ctx.user.id) : null;
    const today = new Date();
    const start = ctx.url.searchParams.get('start') ?? new Date(today.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
    const end = ctx.url.searchParams.get('end') ?? new Date(today.getTime() + 28 * 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}/.test(start) || !/^\d{4}-\d{2}-\d{2}/.test(end)) throw new HttpError(400, 'start and end are dates (YYYY-MM-DD)');
    const cal = (await scraper.calendar(start, end)) as {
      entries?: Record<string, unknown>[];
      watch?: Record<string, unknown>[];
      start?: string;
      end?: string;
      now?: string;
    };
    const { byScraper } = libraryLookups();
    const hide = hides(ctx.user);
    const link = (list: Record<string, unknown>[] | undefined) =>
      (list ?? []).flatMap((e) => {
        const sid = typeof e.series_id === 'number' ? (byScraper.get(e.series_id) ?? null) : null;
        const s = sid !== null ? library.seriesById(sid) : null;
        if (hide && (!s || s.adult)) return [];
        if (shelf && (!s || !shelf.has(s.id))) return [];
        const { series_id: scraperId, ...rest } = e;
        return [{ ...rest, scraper_series_id: scraperId, series_id: s?.id ?? null, cover: s ? s.cover : null }];
      });
    return { connected: true, start: cal.start ?? start, end: cal.end ?? end, now: cal.now ?? nowIso(), entries: link(cal.entries), watch: link(cal.watch) };
  });

  // ------------------------------------------------------------------ the reader's own lists (AniList, MyAnimeList) and ratings

  const serviceOf = (ctx: Ctx): ServiceKey => lists.service(ctx.params.service).key;

  function listJson(user: User, k: ServiceKey) {
    const svc = lists.services[k];
    const row = lists.link(user.id, k);
    const counts = row
      ? (db
          .prepare(
            `SELECT COUNT(*) AS entries, SUM(series_id IS NOT NULL) AS matched FROM tracker_entries
             WHERE user_id = ? AND service = ? AND remote_id > 0 AND status IS NOT NULL AND (adult = 0 OR ? = 1)`,
          )
          .get(user.id, k, row.sync_adult) as { entries: number; matched: number | null })
      : null;
    return {
      service: k,
      name: svc.name,
      available: !!lists.client(k),
      /** The site can't send the reader back here by itself: they paste the address or code (1.2.1). */
      paste: lists.pasteMode(k),
      linked: !!row,
      account: row?.remote_name ?? null,
      linked_at: row?.linked_at ?? null,
      last_sync_at: row?.last_sync_at ?? null,
      last_error: row?.last_error ?? null,
      last_summary: row?.last_summary ? JSON.parse(row.last_summary) : null,
      entries: counts ? Number(counts.entries) : 0,
      unmatched: counts ? Number(counts.entries) - Number(counts.matched ?? 0) : 0,
      import_statuses: row ? row.import_statuses.split(',').filter(Boolean) : [...DEFAULT_IMPORT],
      sync_progress: row ? !!row.sync_progress : true,
      sync_ratings: row ? !!row.sync_ratings : true,
      add_to_list: row ? !!row.add_to_list : true,
      sync_adult: row ? !!row.sync_adult : true,
    };
  }
  const DEFAULT_IMPORT: Status[] = ['reading', 'planning', 'completed', 'paused'];

  router.get('/api/lists', 'user', (ctx) => SERVICES.map((k) => listJson(ctx.user, k)));

  router.post('/api/lists/:service/link', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    const body = await readJson(ctx.req);
    return lists.start(ctx.user.id, k, redirectUrl(ctx.req, k), body.web === true);
  });

  /** The reader pastes what the site gave them: the address it sent them to, the code, or AniList's token. */
  router.post('/api/lists/:service/finish', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    const body = await readJson(ctx.req);
    await lists.finishPasted(ctx.user.id, k, str(body.input, 'input') ?? '');
    return listJson(ctx.user, k);
  });

  // The list site sends the reader's browser back here; the state says whose account it is.
  router.get('/api/lists/:service/callback', 'open', async (ctx) => {
    const k = serviceOf(ctx);
    const name = lists.services[k].name;
    const q = ctx.url.searchParams;
    let title: string;
    let text: string;
    let ok = false;
    let web = false;
    const pending = q.get('state') ?? '';
    try {
      if (q.get('error'))
        throw new HttpError(
          400,
          q.get('error') === 'access_denied' ? `You didn't allow ManhuaReader on ${name}.` : `${name} said: ${q.get('error_description') ?? q.get('error')}`,
        );
      const code = q.get('code');
      if (!code) throw new HttpError(400, `${name} sent no code back.`);
      const done = await lists.finish(k, code, pending);
      web = done.web;
      ok = true;
      title = `${name} is linked`;
      text = `Signed in as ${done.account.name}. ManhuaReader brings your list over now. You can close this page and go back to ManhuaReader.`;
    } catch (e) {
      title = `${name} isn't linked`;
      text = e instanceof HttpError ? e.message : 'Something went wrong. Try again from ManhuaReader.';
      if (!(e instanceof HttpError)) console.error(e);
    }
    if (web) {
      ctx.res.writeHead(302, { Location: `/settings/lists?list=${k}&linked=${ok ? 1 : 0}`, 'Cache-Control': 'no-store' });
      ctx.res.end();
      return HANDLED;
    }
    const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4efe6;color:#1d1b18;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}
main{max-width:420px}h1{font-size:22px;margin:0 0 8px}.mark{color:${ok ? '#d3381c' : '#6b6359'};font-size:28px}a{color:#d3381c}</style></head>
<body><main><div class="mark">${ok ? '●' : '○'}</div><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="manhuareader://settings">Open ManhuaReader</a> · <a href="/settings">Open it here</a></p></main></body></html>`;
    ctx.res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    ctx.res.end(html);
    return HANDLED;
  });

  router.delete('/api/lists/:service', 'user', (ctx) => {
    const k = serviceOf(ctx);
    lists.unlink(ctx.user.id, k);
    return listJson(ctx.user, k);
  });

  router.put('/api/lists/:service', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    const body = await readJson(ctx.req);
    let statuses: Status[] | undefined;
    if (body.import_statuses !== undefined) {
      if (!Array.isArray(body.import_statuses)) throw new HttpError(400, `import_statuses is a list of ${STATUSES.join(', ')}`);
      statuses = body.import_statuses as Status[];
    }
    lists.updateLink(ctx.user.id, k, {
      import_statuses: statuses,
      sync_progress: bool(body.sync_progress, 'sync_progress'),
      sync_ratings: bool(body.sync_ratings, 'sync_ratings'),
      add_to_list: bool(body.add_to_list, 'add_to_list'),
      sync_adult: bool(body.sync_adult, 'sync_adult'),
    });
    return listJson(ctx.user, k);
  });

  router.post('/api/lists/:service/sync', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    const summary = await lists.sync(ctx.user.id, k);
    return { ...listJson(ctx.user, k), summary };
  });

  /** What is on the list, and which series here each entry is (null: not on this server). */
  router.get('/api/lists/:service/entries', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    const only = ctx.url.searchParams.get('only');
    const visible = new Map(visibleSeries(ctx.user).map((s) => [s.id, s]));
    const adultOff = !lists.link(ctx.user.id, k)?.sync_adult;
    return lists
      .entries(ctx.user.id, k)
      .filter((e) => e.status !== null && !(adultOff && (e.adult || (e.series_id !== null && visible.get(e.series_id)?.adult))))
      .filter((e) => (only === 'unmatched' ? e.series_id === null : only === 'matched' ? e.series_id !== null : true))
      .filter((e) => e.series_id === null || visible.has(e.series_id))
      .map((e) => ({
        remote_id: e.remote_id,
        title: e.title,
        cover: e.cover,
        url: lists.services[k].url(e.remote_id),
        status: e.status,
        progress: e.progress,
        score: e.score,
        total_chapters: e.total_chapters,
        series_id: e.series_id,
        series_title: e.series_id !== null ? (visible.get(e.series_id)?.title ?? null) : null,
        matched_by: e.matched_by,
      }));
  });

  router.get('/api/lists/:service/search', 'user', async (ctx) => {
    const k = serviceOf(ctx);
    return lists.search(ctx.user.id, k, ctx.url.searchParams.get('q') ?? '');
  });

  router.get('/api/series/:id/lists', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id) };
  });

  /** The reader picks the entry on a list for a series: `{"remote_id": 105398}`, or `null` for "not on this site". */
  router.put('/api/series/:id/lists/:service', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const k = serviceOf(ctx);
    seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    const rid = body.remote_id === null ? null : int(body.remote_id as number, 'remote_id', { min: 1 });
    await lists.match(ctx.user.id, k, id, rid);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id) };
  });

  /** The reader's own rating, 1 to 100 (null: none). Goes to the linked lists too. */
  router.put('/api/series/:id/rating', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    const score = body.score === null ? null : int(body.score as number, 'score', { min: 1, max: 100 });
    return { series_id: id, rating: lists.setRating(ctx.user.id, id, score) };
  });

  // ------------------------------------------------------------------ chapters, pages, progress

  function chapterOr404(user: User, id: number) {
    const c = library.chapter(id);
    if (!c || (c.adult && hides(user))) throw new HttpError(404, 'Chapter not found');
    return c;
  }

  router.get('/api/chapters/:id', 'user', async (ctx) => {
    const c = await chapterOr404(ctx.user, int(ctx.params.id, 'id'));
    const progress = progressMap(db, ctx.user.id, [c.series_id]);
    return {
      id: c.id,
      series_id: c.series_id,
      series_title: c.series_title,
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

  router.get('/api/chapters/:id/pages/:index', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const index = int(ctx.params.index, 'index', { min: 0 });
    const s = library.seriesOfChapter(id);
    if (!s || (s.adult && hides(ctx.user))) throw new HttpError(404, 'Chapter not found');
    const etag = `"p${id}-${index}-${ctx.url.searchParams.get('v') ?? ''}"`;
    if (ctx.req.headers['if-none-match'] === etag) return sendBytes(ctx, Buffer.alloc(0), 'image/jpeg', 'private, max-age=2592000, immutable', etag);
    let page;
    try {
      page = library.page(id, index);
    } catch (e) {
      throw new HttpError(500, `Can't read this chapter's file: ${(e as Error).message}`);
    }
    if (!page) throw new HttpError(404, 'No such page');
    return sendBytes(ctx, page.data, imageType(page.name), 'private, max-age=2592000, immutable', etag);
  });

  router.get('/api/chapters/:id/file', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    chapterOr404(ctx.user, id);
    const path = library.chapterFile(id);
    if (!path) throw new HttpError(404, 'This chapter is a folder of images, not one file');
    const st = statSync(path);
    ctx.res.writeHead(200, {
      'Content-Type': 'application/vnd.comicbook+zip',
      'Content-Length': st.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.split(/[\\/]/).pop() ?? 'chapter.cbz')}`,
    });
    if (ctx.req.method === 'HEAD') ctx.res.end();
    else createReadStream(path).pipe(ctx.res);
    return HANDLED;
  });

  router.put('/api/progress/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const series = library.seriesOfChapter(id);
    if (!series || (series.adult && hides(ctx.user))) throw new HttpError(404, 'Chapter not found');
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
    if (saved.completed) lists.schedule(ctx.user.id, series.id);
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
      if (!s) throw new HttpError(404, 'Series not found');
      const upTo = typeof body.up_to === 'number' ? body.up_to : null;
      for (const c of s.chapter_list) if (upTo === null || c.number <= upTo) ids.add(c.id);
    }
    for (const s of series) for (const c of s.chapter_list) if (ids.has(c.id)) picked.push({ id: c.id, series_id: s.id, pages: c.pages });
    const changed = markRead(db, ctx.user.id, picked, read);
    if (read) for (const sid of new Set(picked.map((c) => c.series_id))) lists.schedule(ctx.user.id, sid);
    return { changed };
  });

  bookRoutes(router, { db, books, chaptarr, hides });

  // ------------------------------------------------------------------ requests

  function serveWeb(req: IncomingMessage, res: ServerResponse, url: URL): void {
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok\n');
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
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Length': statSync(file).size,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
    if (!api) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { detail: 'Method not allowed' });
      return serveWeb(req, res, url);
    }
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      const found = router.match(req.method ?? 'GET', url.pathname);
      if (!found) throw new HttpError(404, 'Not found');
      if ('allowed' in found) throw new HttpError(405, 'Method not allowed', { Allow: found.allowed.join(', ') });
      const token = requestToken(req, url);
      const ctx = { req, res, url, params: found.params, token, ip: req.socket.remoteAddress ?? '' } as Ctx;
      if (found.route.access !== 'open') {
        const user = accounts.sessionUser(token);
        if (!user) throw new HttpError(401, accounts.count() ? 'Sign in first' : 'Create the first account first');
        if (found.route.access === 'admin' && user.role !== 'admin') throw new HttpError(403, 'Only admins can do that');
        ctx.user = user;
      }
      const out = await found.route.handler(ctx);
      if (out === HANDLED) return;
      sendJson(res, res.statusCode && res.statusCode !== 200 ? res.statusCode : 200, out);
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (e instanceof HttpError) return sendJson(res, e.status, { detail: e.message }, e.headers);
      console.error(e);
      sendJson(res, 500, { detail: 'Something went wrong on the ManhuaReader server' });
    }
  }

  function close(): void {
    for (const t of timers) clearInterval(t);
    lists.stop();
    metadata.stop();
  }

  return { handle, accounts, settings, scraper, library, books, chaptarr, metadata, db, lists, close };
}
