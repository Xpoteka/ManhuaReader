/**
 * ManhuaReader's server: accounts, sign-in, reading progress, each account's library and 18+
 * choices, plus the web app. Series, chapters and pages come from the library folders it reads
 * itself (library.ts), with metadata it looks up itself (metadata.ts). ManhuaScraper is optional
 * (scraper.ts): requests, missing chapters and release dates when an admin connects it.
 *
 * Everything the apps call is under /api (see docs/server.md). Anything else is the web app.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { type Kept, type PictureSize, sizesHint } from './artwork.ts';
import { Accounts, hidesAdult, maySeeAdult, MEDIA_TOKEN_HOURS, MIN_PASSWORD, publicUser, type Session, type User } from './auth.ts';
import { type Db, nowIso, Settings, tx } from './db.ts';
import { forYou, type Item, MOODS, type Signal, type Touch, type Trait } from './foryou.ts';
import { bool, type Ctx, HANDLED, HttpError, int, openFile, pipeFile, readJson, readText, revalidate, Router, sendJson, sendWholeFile, str } from './http.ts';
import { imageType } from './images.ts';
import { AHEAD_PAGES, COVER_QUALITY, COVER_SIZES, COVER_WIDTH, type CoverSize, PAGE_QUALITY, pageWidth, Shrinker } from './shrink.ts';
import { bookRoutes } from './bookroutes.ts';
import { Books } from './books.ts';
import { Chaptarr } from './chaptarr.ts';
import { allowedPath, folderPlaces, inside, listFolders, mountHow, notMountedHelp, readMounts, realPath } from './folders.ts';
import { type FoundSeries, mergeFound } from './discover.ts';
import { originOf } from './net.ts';
import { Library, LIBRARY_KINDS, type LibraryKind, type Series } from './library.ts';
import { CONTENTS, type Content, contentOf, leftOut, ListSync, type TrackerRow } from './listsync.ts';
import { artVersion, Metadata, type MetadataUrls } from './metadata.ts';
import { nameKey, People, type PeopleRole } from './people.ts';
import {
  advanceStatus,
  brief,
  card,
  derivedStatus,
  finishedSince,
  isShelfStatus,
  markRead,
  progressJson,
  progressMap,
  readingStats as readerTotals,
  saveProgress,
  setShelfStatus,
  shelfIds,
  shelfStatuses,
} from './reading.ts';
import { INDEXER_KEY, normalizeUrl, Scraper, type ScraperFound } from './scraper.ts';
import { DEFAULT_URLS, services, SERVICES, STATUSES, type ServiceKey, type Status, type TrackerUrls } from './trackers.ts';
import { isLanguage, languages, msg, requestLanguage, sayIn, tr } from './i18n.ts';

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
  /** The most the smaller copies may take on the disk (MANHUAREADER_SHRUNK_MAX_MB); the least used go first. */
  shrunkBudgetBytes?: number;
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
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const ROBOTS = 'User-agent: *\nDisallow: /\n';

/** Compares two secrets in constant time. */
function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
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
  const library = new Library({
    db,
    defaultPaths: opts.libraryPaths,
    onChange: (ids) => {
      metadata.schedule(2_000);
      if (opts.shrinkAhead) void coversAhead(ids);
      // new series get their credits; changed ones without metadata read their ComicInfo.xml again
      people.invalidate();
      people.backfill();
      people.index(ids.filter((id) => !metadata.data(id)));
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
  const people = new People({ db, library, meta: metadata, dataDir: opts.dataDir, background: opts.metadataBackground });
  people.backfill();
  const shrinker = new Shrinker({ dataDir: opts.dataDir, enabled: opts.shrink ?? true, quiet: opts.quiet, budgetBytes: opts.shrunkBudgetBytes });

  /** A cover, named so that the name changes when the cover does, and read only when a copy is made. */
  function coverSource(id: number): { key: string; type: string; read: () => Buffer | null } | null {
    const stamp = library.coverStamp(id);
    if (!stamp) return null;
    const read = () => {
      const c = library.cover(id);
      return !c ? null : 'path' in c ? readFileSync(c.path) : c.data;
    };
    return { key: stamp.key, type: imageType(stamp.name), read };
  }

  /** The smaller copies of these series' covers, made ahead of time so lists never wait for one. */
  async function coversAhead(ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i++) {
      // a few at a time: a big library is looked at without holding the server up
      if (i % 50 === 49) await new Promise((r) => setImmediate(r));
      const src = coverSource(ids[i]);
      if (!src) continue;
      for (const size of COVER_SIZES.split('') as CoverSize[]) shrinker.ahead(src.key, src.type, { width: COVER_WIDTH[size], quality: COVER_QUALITY, cover: true }, src.read);
    }
  }
  if (opts.shrinkAhead) {
    // every cover once after a start (those made before are only looked at), behind what anybody asks for
    const t = setTimeout(() => void coversAhead(library.allSeries().map((s) => s.id)), 20_000);
    t.unref?.();
  }
  const lists = new ListSync({ db, settings, library, services: services(opts.trackerUrls ?? DEFAULT_URLS), pushDelayMs: opts.listPushDelayMs });
  const timers: ReturnType<typeof setInterval>[] = [];
  if (opts.listSyncEveryMs) timers.push(setInterval(() => void lists.syncAll(), opts.listSyncEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void library.scan(), opts.scanEveryMs));
  // books: the same quick look; Chaptarr's details once an hour (new books also ask right after their scan)
  if (opts.scanEveryMs) timers.push(setInterval(() => void books.scan(), opts.scanEveryMs));
  if (opts.scanEveryMs) timers.push(setInterval(() => void chaptarr.sync(), 60 * 60_000));
  // the smaller copies stay under their budget: a look a minute after a start, then every six hours
  if (opts.shrinkAhead) {
    const first = setTimeout(() => void shrinker.prune(), 60_000);
    first.unref?.();
    timers.push(setInterval(() => void shrinker.prune(), 6 * 3600_000));
  }
  for (const t of timers) t.unref?.();
  // the book folders given at start (MANHUAREADER_BOOKS) are mounted for ManhuaReader too
  const rootList = (opts.libraryRoots ?? []).filter(Boolean);
  const libraryRoots = (rootList.length ? [...rootList, ...(opts.bookPaths ?? []).filter(Boolean)] : []).map((r) => resolve(r));

  /** The public address as typed: a whole http(s) address, no path; https unless it is on the home network. */
  function publicUrlSetting(input: string): string {
    let url: URL;
    let v: string;
    try {
      v = normalizeUrl(input);
      url = new URL(v);
    } catch {
      throw new HttpError(400, msg('"{input}" isn\'t a web address. Use the address people open, like https://read.example.com.', { input: input.trim() }));
    }
    if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, msg('The public address starts with https://'));
    return v;
  }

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

  /** Admin pages from outside the home network: 'two_factor' (with two-step sign-in, the default) or 'never'. */
  const adminRemote = () => (settings.get('admin_remote') === 'never' ? 'never' : 'two_factor');
  /** May this sign-in use admin pages from where it is? */
  const adminHere = (session: Session, home: boolean) => home || (adminRemote() === 'two_factor' && session.user.two_factor && session.two_factor);

  /**
   * While there is no account, the first one can be made from the home network, or from anywhere
   * with this code (printed in the server's log), so a stranger can't claim an empty server.
   */
  let setupCode: string | null = null;
  function ensureSetupCode(): void {
    if (accounts.count() || setupCode) return;
    setupCode = randomBytes(6).toString('hex');
    if (!opts.quiet) console.log(`ManhuaReader has no account yet. From outside your home network, create the first one with the setup code ${setupCode}`);
  }
  ensureSetupCode();

  router.get('/api/server', 'open', async (ctx) => {
    const user = accounts.sessionUser(ctx.token);
    return {
      app: 'ManhuaReader',
      version,
      setup_required: accounts.count() === 0,
      /** The first account needs the setup code from the server's log (not on the home network). */
      setup_code_required: accounts.count() === 0 && !ctx.origin.home,
      authenticated: !!user,
      min_password: MIN_PASSWORD,
      /** Pictures load with a picture token (GET /api/media-token), not the sign-in. */
      media_tokens: true,
      two_factor: true,
    };
  });

  /** A new sign-in, with the picture token that goes with it. */
  function signedIn(ctx: Ctx, user: User, device: unknown, twoFactor: boolean) {
    const s = accounts.startSession(user, deviceName(ctx.req, device), { ip: ctx.ip, twoFactor });
    const session = accounts.session(s.token)!;
    const media = accounts.mediaToken(session);
    return { token: s.token, expires_at: s.expires_at, media_token: media.token, media_expires_at: media.expires_at };
  }

  router.post('/api/setup', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    if (accounts.count()) throw new HttpError(409, msg('There are accounts already. Sign in instead.'));
    if (!ctx.origin.home) {
      ensureSetupCode();
      const counted = accounts.attempt(ctx.ip);
      const given = typeof body.setup_code === 'string' ? body.setup_code.trim().toLowerCase() : '';
      if (!given || !setupCode || given !== setupCode) {
        throw new HttpError(
          403,
          given
            ? msg('Wrong setup code. It is in the ManhuaReader server log.')
            : msg('Create the first account from your home network, or enter the setup code from the ManhuaReader server\'s log.'),
          {},
          { setup_code_required: true },
        );
      }
      counted.undo();
    }
    const user = await accounts.create({ username: body.username, password: body.password, role: 'admin', allow_adult: true });
    if (accounts.count() > 1) {
      accounts.remove(user.id); // two first admins at once: keep the other
      throw new HttpError(409, msg('There are accounts already. Sign in instead.'));
    }
    setupCode = null;
    accounts.log('setup', { user, ip: ctx.ip, detail: ctx.origin.home ? 'home network' : 'setup code' });
    return { ...signedIn(ctx, user, body.device, false), user: publicUser(user), version };
  });

  /** Checks a password whose try is counted already; a server too busy to check it doesn't count as a wrong one. */
  async function verifyCounted(counted: { undo: () => void }, name: string, password: unknown): Promise<User | null> {
    try {
      return await accounts.verify(name, String(password ?? ''));
    } catch (e) {
      counted.undo();
      throw e;
    }
  }

  router.post('/api/login', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    const name = String(body.username ?? '');
    if (!accounts.count()) throw new HttpError(409, msg('Create the first account first.'));
    // counted before the slow check, so tries sent at once can't all slip past the lockout
    const counted = accounts.attempt(ctx.ip, name);
    const user = await verifyCounted(counted, name, body.password);
    if (!user) {
      accounts.log('login_failed', { username: name.slice(0, 64), ip: ctx.ip, user: accounts.find(name) });
      throw new HttpError(401, msg('Wrong user name or password'));
    }
    let twoFactor = false;
    if (user.two_factor) {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!code) {
        counted.undo(); // the password was right: the apps ask for the code next
        throw new HttpError(401, msg('Enter the code from your authenticator app'), {}, { two_factor_required: true });
      }
      const how = accounts.checkSecondFactor(user, code);
      if (!how) {
        accounts.log('login_failed', { user, ip: ctx.ip, detail: 'wrong two-step code' });
        throw new HttpError(401, msg('That code doesn\'t match. Use the newest code, or a recovery code.'), {}, { two_factor_required: true });
      }
      twoFactor = true;
      if (how === 'recovery') accounts.log('recovery_code_used', { user, ip: ctx.ip, detail: `${accounts.recoveryCodesLeft(accounts.get(user.id)!)} left` });
    }
    accounts.succeeded(ctx.ip, name);
    const s = signedIn(ctx, user, body.device, twoFactor);
    accounts.log('login', { user, ip: ctx.ip, detail: deviceName(ctx.req, body.device) });
    return { ...s, username: user.username, user_id: user.id, role: user.role, two_factor: user.two_factor, version };
  });

  router.post('/api/logout', 'user', (ctx) => {
    accounts.endSession(ctx.token);
    return { ok: true };
  });

  /** A fresh picture token for this sign-in (the apps fetch one a day). */
  router.get('/api/media-token', 'user', (ctx) => ({ ...accounts.mediaToken(ctx.session), hours: MEDIA_TOKEN_HOURS }));

  const meJson = (u: User, session?: Session, home = false) => ({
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
    recovery_codes_left: u.two_factor ? accounts.recoveryCodesLeft(u) : null,
    /** Admin pages work from where this request came from (home network, or two-step sign-in). */
    admin_here: u.role === 'admin' && !!session && adminHere(session, home),
    home_network: home,
    /** The language this reader chose for the apps (1.24.0); null: each device's own. */
    language: u.language ?? null,
  });
  function bookCounts(u: User) {
    const list = books.all().filter((b) => !(b.adult && hides(u)));
    return { ebooks: list.filter((b) => b.kind === 'ebook').length, audiobooks: list.filter((b) => b.kind === 'audiobook').length };
  }

  router.get('/api/me', 'user', (ctx) => meJson(ctx.user, ctx.session, ctx.origin.home));

  router.put('/api/me', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    let u = ctx.user;
    const out: Record<string, unknown> = {};
    const show = bool(body.show_adult, 'show_adult');
    if (body.reset_show_adult === true || show !== undefined) {
      if (show && !maySeeAdult(u)) throw new HttpError(403, msg('An admin has not allowed 18+ series for this account'));
      u = await accounts.update(u.id, { show_adult: body.reset_show_adult === true ? null : show });
    }
    if (body.language !== undefined) {
      if (body.language !== null && !isLanguage(body.language)) throw new HttpError(400, `language is null or one of ${languages().join(', ')}`);
      u = await accounts.update(u.id, { language: body.language });
    }
    const username = str(body.username, 'username', { optional: true });
    const password = str(body.password, 'password', { optional: true });
    if (username || password) {
      // a wrong current password counts like a wrong sign-in (1.34.0)
      await checkCurrentPassword(ctx, body.current_password);
      const before = u.username;
      u = await accounts.update(u.id, { username: username || undefined, password: password || undefined });
      if (username && username !== before) accounts.log('username_changed', { user: u, ip: ctx.ip, detail: `${before} → ${u.username}` });
      if (password) {
        accounts.endSessions(u.id); // every device, this one too: it gets a new token
        Object.assign(out, signedIn(ctx, u, body.device, ctx.session.two_factor));
        accounts.log('password_changed', { user: u, ip: ctx.ip });
      }
    }
    return { ...meJson(u, ctx.session, ctx.origin.home), ...out };
  });

  // ------------------------------------------------------------------ own devices and two-step sign-in

  /** This reader's totals (1.31.0): the apps' cultivation realm. */
  router.get('/api/me/stats', 'user', (ctx) => readerTotals(db, ctx.user.id, visibleSeries(ctx.user)));

  router.get('/api/me/sessions', 'user', (ctx) => accounts.sessions(ctx.user.id).map((s) => ({ ...s, current: s.id === ctx.session.id })));

  router.delete('/api/me/sessions/:id', 'user', (ctx) => {
    if (!accounts.endSessionById(ctx.user.id, ctx.params.id)) throw new HttpError(404, msg('No such device'));
    accounts.log('signed_out_device', { user: ctx.user, ip: ctx.ip, detail: ctx.params.id === ctx.session.id ? 'this device' : null });
    return { ok: true };
  });

  /** Signs every other device out. */
  router.post('/api/me/sessions/logout-others', 'user', (ctx) => {
    accounts.endSessions(ctx.user.id, ctx.token);
    accounts.log('signed_out_others', { user: ctx.user, ip: ctx.ip });
    return { ok: true };
  });

  /** The password again, counted like a sign-in: wrong ones lock out as on the sign-in page. */
  async function checkCurrentPassword(ctx: Ctx, given: unknown): Promise<void> {
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    const ok = await verifyCounted(counted, ctx.user.username, given);
    if (ok) accounts.succeeded(ctx.ip, ctx.user.username);
    else {
      accounts.log('password_check_failed', { user: ctx.user, ip: ctx.ip });
      throw new HttpError(400, msg('The current password is wrong'));
    }
  }

  /**
   * An admin turns two-step sign-in on from the home network only (1.34.0): from the internet a stolen
   * password alone would otherwise be enough to add the thief's own authenticator, and with it the
   * admin pages from anywhere. Readers may turn it on from anywhere.
   */
  function mayEnrollHere(ctx: Ctx): void {
    if (ctx.user.role === 'admin' && !ctx.origin.home && !(ctx.user.two_factor && ctx.session.two_factor))
      throw new HttpError(403, msg('Change this from your home network'), {}, { admin_needs: 'home' });
  }

  /** Step 1: a new secret for the authenticator app (asks for the password again). */
  router.post('/api/me/two-factor', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is on already. Turn it off first to move it to another app.'));
    mayEnrollHere(ctx);
    await checkCurrentPassword(ctx, body.current_password);
    return accounts.startTwoFactor(ctx.user);
  });

  /** Step 2: the first code from the app turns it on; the answer holds the recovery codes, shown once. */
  router.post('/api/me/two-factor/confirm', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    mayEnrollHere(ctx);
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    const codes = accounts.confirmTwoFactor(ctx.user, str(body.code, 'code') ?? '');
    counted.undo();
    // This device just proved it. Only on the home network does that count as a two-step sign-in: from
    // the internet the device signs in again with a code before admin pages work there.
    const proved = ctx.origin.home;
    if (proved) accounts.markTwoFactor(ctx.token);
    accounts.log('two_factor_on', { user: ctx.user, ip: ctx.ip });
    return { ...meJson(accounts.get(ctx.user.id)!, { ...ctx.session, two_factor: proved || ctx.session.two_factor }, ctx.origin.home), recovery_codes: codes };
  });

  /** Turns it off: needs the password and a code (or a recovery code). */
  router.post('/api/me/two-factor/disable', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (!ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is off'));
    await checkCurrentPassword(ctx, body.current_password);
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    if (!accounts.checkSecondFactor(ctx.user, String(body.code ?? ''))) throw new HttpError(400, msg('That code doesn\'t match'));
    counted.undo();
    accounts.disableTwoFactor(ctx.user.id);
    accounts.log('two_factor_off', { user: ctx.user, ip: ctx.ip });
    return meJson(accounts.get(ctx.user.id)!, { ...ctx.session, two_factor: false }, ctx.origin.home);
  });

  /** New recovery codes (the old ones stop working). */
  router.post('/api/me/two-factor/recovery-codes', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (!ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is off'));
    await checkCurrentPassword(ctx, body.current_password);
    const codes = accounts.newRecoveryCodes(ctx.user.id);
    accounts.log('recovery_codes_renewed', { user: ctx.user, ip: ctx.ip });
    return { recovery_codes: codes };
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
    accounts.log('user_created', { user: ctx.user, ip: ctx.ip, detail: `${u.username} (${u.role}${u.allow_adult ? ', 18+' : ''})` });
    ctx.res.statusCode = 201;
    return userJson(u, ctx.user);
  });

  router.put('/api/users/:id', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const before = accounts.get(id);
    const u = await accounts.update(id, { username: body.username, password: body.password, role: body.role, allow_adult: body.allow_adult });
    if (body.password) accounts.endSessions(id, id === ctx.user.id ? ctx.token : null);
    if (body.reset_two_factor === true && u.two_factor) accounts.disableTwoFactor(id);
    const changes = [
      before && before.username !== u.username ? `name ${before.username} → ${u.username}` : null,
      before && before.role !== u.role ? `role ${u.role}` : null,
      before && before.allow_adult !== u.allow_adult ? `18+ ${u.allow_adult ? 'allowed' : 'not allowed'}` : null,
      body.password ? 'new password' : null,
      body.reset_two_factor === true && before?.two_factor ? 'two-step sign-in turned off' : null,
    ].filter(Boolean);
    if (changes.length) accounts.log('user_changed', { user: ctx.user, ip: ctx.ip, detail: `${u.username}: ${changes.join(', ')}` });
    return userJson(accounts.get(id)!, ctx.user);
  });

  router.post('/api/users/:id/logout', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    const u = accounts.get(id);
    if (!u) throw new HttpError(404, msg('No such user'));
    accounts.endSessions(id, id === ctx.user.id ? ctx.token : null);
    accounts.log('user_signed_out', { user: ctx.user, ip: ctx.ip, detail: u.username });
    return { ok: true };
  });

  router.delete('/api/users/:id', 'admin', (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (id === ctx.user.id) throw new HttpError(400, msg('You can\'t remove yourself'));
    const gone = accounts.get(id);
    accounts.remove(id); // their progress, library and sign-ins go with them
    accounts.log('user_removed', { user: ctx.user, ip: ctx.ip, detail: gone?.username ?? String(id) });
    return { ok: true };
  });

  /** The address the list sites send readers back to: Settings' public address, or the one this request came to. */
  function publicBase(req: IncomingMessage | null): string {
    const set = settings.get('public_url');
    if (set) return set;
    // Without a saved public address only a request straight from the home network names it: headers
    // that came through the internet (Host, X-Forwarded-Host) could name any site.
    if (!req || !originOf(req).home) return '';
    return `http://${req.headers.host || 'localhost'}`;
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
      throw new HttpError(400, msg('"{v}" isn\'t a whole web address. Copy it from the site, like http://10.10.10.47:8788/api/lists/mal/callback.', { v }));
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
      library_hook: { url: `${publicBase(req) || 'http://<this server>'}/api/library/changed`, secret: hookSecret() },
      public_url: settings.get('public_url') ?? '',
      admin_remote: adminRemote(),
      library_roots: libraryRoots,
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
    const changed = Object.keys(body)
      .filter((k) => body[k] !== undefined)
      .map((k) => (/secret|key/.test(k) ? `${k} (hidden)` : `${k}=${String(body[k]).slice(0, 80)}`));
    if (changed.length) accounts.log('settings_changed', { user: ctx.user, ip: ctx.ip, detail: changed.join(', ') });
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
    if (pub !== undefined) settings.set('public_url', pub.trim() ? publicUrlSetting(pub) : null);
    const remote = str(body.admin_remote, 'admin_remote', { optional: true });
    if (remote !== undefined) {
      if (remote !== 'two_factor' && remote !== 'never') throw new HttpError(400, 'admin_remote: two_factor or never');
      if (remote === 'two_factor' && !ctx.origin.home && !adminHere(ctx.session, false)) throw new HttpError(403, msg('Change this from your home network'));
      settings.set('admin_remote', remote === 'never' ? 'never' : null);
    }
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

  function folderOptions() {
    return { roots: libraryRoots, mounts: readMounts(opts.mountInfo), hidden: [opts.dataDir, opts.webRoot ?? ''] };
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
    if (!given || !sameSecret(given, hookSecret())) throw new HttpError(401, msg('Wrong or missing secret (Settings › Library shows it)'));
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
    const rows = new Map(
      (
        db.prepare('SELECT series_id, data, matched_by, adult_override FROM series_meta').all() as {
          series_id: number;
          data: string | null;
          matched_by: string | null;
          adult_override: number | null;
        }[]
      ).map((r) => [r.series_id, r]),
    );
    const out: { series_id: number; title: string; reasons: string[] }[] = [];
    for (const s of library.allSeries()) {
      if (s.adult) continue;
      const row = rows.get(s.id);
      if (row && row.adult_override !== null) continue; // an admin said "not 18+"
      const reasons: string[] = [];
      let data: { genres?: string[]; tags?: { name: string; adult?: boolean }[] } | null = null;
      try {
        data = row?.data ? JSON.parse(row.data) : null;
      } catch {
        data = null;
      }
      if (!data) reasons.push(row?.matched_by === 'none' ? 'No match on AniList, MangaUpdates or MangaDex' : 'No details looked up yet');
      const genres = (data?.genres ?? []).filter((g) => MATURE_GENRES.has(g.toLowerCase()));
      if (genres.length) reasons.push(`Genres: ${genres.join(', ')}`);
      const tags = (data?.tags ?? []).filter((t) => t.adult || MATURE_GENRES.has(t.name.toLowerCase())).map((t) => t.name);
      if (tags.length) reasons.push(`Tags: ${tags.slice(0, 5).join(', ')}`);
      if (reasons.length) out.push({ series_id: s.id, title: s.title, reasons });
    }
    return { series: out.sort((a, b) => a.title.localeCompare(b.title)), checked: library.allSeries().length };
  });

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

  // ------------------------------------------------------------------ the library

  /** Series this user may see, with or without chapters. */
  function visibleSeries(user: User): Series[] {
    const all = library.allSeries();
    return hides(user) ? all.filter((s) => !s.adult) : all;
  }

  function seriesOr404(user: User, id: number): Series {
    const s = library.seriesById(id);
    if (!s || (s.adult && hides(user))) throw new HttpError(404, msg('Series not found'));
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

  /** Sends a picture file from the disk (a smaller copy, shrink.ts); null when it went away meanwhile. */
  async function sendFile(ctx: Ctx, path: string, type: string, cache: string, etag: string): Promise<typeof HANDLED | null> {
    if (ctx.req.headers['if-none-match'] === etag) {
      ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      ctx.res.end();
      return HANDLED;
    }
    const file = await openFile(path);
    if (!file) return null;
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag });
    pipeFile(ctx.res, file);
    return HANDLED;
  }

  /** `?size=m` or `?size=s` on a picture: the smaller copy its site keeps (artwork.ts), for lists and rows. */
  function sizeOf(ctx: Ctx): PictureSize | null {
    const size = ctx.url.searchParams.get('size');
    return size === 'm' || size === 's' ? size : null;
  }

  /**
   * Sends a kept picture (artwork.ts) from the disk. A kept picture never changes (a new address is a new
   * file under a new `?v=`), so the apps keep it for a year and never ask again.
   */
  async function sendKept(ctx: Ctx, kept: Kept): Promise<typeof HANDLED> {
    const cache = 'private, max-age=31536000, immutable';
    const etag = `"${kept.key.replace(/[^\w.-]/g, '_')}"`;
    if (ctx.req.headers['if-none-match'] === etag) {
      ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      ctx.res.end();
      return HANDLED;
    }
    const file = await openFile(kept.path);
    if (!file) {
      metadata.art.forget(kept); // the file was taken away: fetched again the next time
      throw new HttpError(404, msg('No such picture'));
    }
    ctx.res.writeHead(200, { 'Content-Type': kept.type, 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag });
    pipeFile(ctx.res, file);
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
    const statuses = shelfStatuses(db, ctx.user.id);
    const hide = hides(ctx.user);
    revalidate(ctx.res); // big and seldom changed: an unchanged list answers 304 (1.34.0)
    // `people`: who is credited (ids), for the Staff and Studios filters; their names come from /api/library/people (1.14.0)
    return pick.map((s) => ({ ...card(s, progress, shelf, statuses), tags: tagNames(s.id, hide), people: people.idsForSeries(s.id) }));
  });

  /** The names the Library's Staff and Studios filters offer (1.14.0): everyone credited on a series this user may see. */
  router.get('/api/library/people', 'user', (ctx) => people.filterNames(seesSeries(ctx.user)));

  /** A series' tag names (1.8.0, for the Library's tag filter); 18+ tags not for those who hide 18+. */
  function tagNames(seriesId: number, hide: boolean): string[] {
    return (metadata.data(seriesId)?.tags ?? []).filter((t) => !(hide && t.adult)).map((t) => t.name);
  }

  /** May this user see this series? */
  function seesSeries(user: User): (id: number) => boolean {
    const hide = hides(user);
    return (id) => {
      const s = library.seriesById(id);
      return !!s && !(hide && s.adult);
    };
  }

  /**
   * The Library's search beyond titles (1.8.0): other titles, people and companies, tags and genres.
   * The app matches titles itself (also offline); this adds the rest, and the people who match.
   */
  router.get('/api/search', 'user', (ctx) => {
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) return { series: [], people: [], people_total: 0, tags: [] };
    const low = q.toLowerCase();
    const sees = seesSeries(ctx.user);
    const hide = hides(ctx.user);
    const hits = new Map<number, { id: number; field: string; text: string }>();
    const tagCounts = new Map<string, number>();
    for (const s of visibleSeries(ctx.user)) {
      if (s.title.toLowerCase().includes(low)) continue; // the app finds those
      const facts = metadata.facts(s.id);
      const alt = facts?.alt_titles.find((t) => t.toLowerCase().includes(low));
      if (alt) {
        hits.set(s.id, { id: s.id, field: 'title', text: alt });
        continue;
      }
      const tag = tagNames(s.id, hide).find((t) => t.toLowerCase().includes(low)) ?? s.genres.find((g) => g.toLowerCase().includes(low));
      if (tag) hits.set(s.id, { id: s.id, field: 'tag', text: tag });
    }
    for (const s of visibleSeries(ctx.user)) {
      for (const t of new Set([...tagNames(s.id, hide), ...s.genres])) if (t.toLowerCase().includes(low)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    for (const [id, name] of people.seriesByName(q))
      if (!hits.has(id) && sees(id) && !library.seriesById(id)!.title.toLowerCase().includes(low)) hits.set(id, { id, field: 'person', text: name });
    const found = people.list({ visible: sees, q, sort: 'works' });
    const k = nameKey(q);
    return {
      series: [...hits.values()],
      people: found.slice(0, 12),
      people_total: found.length,
      tags: [...tagCounts.entries()]
        .sort((a, b) => Number(nameKey(b[0]) === k) - Number(nameKey(a[0]) === k) || b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([name, count]) => ({ name, count })),
    };
  });

  // ------------------------------------------------------------------ people and companies (1.8.0)

  router.get('/api/people', 'user', (ctx) => {
    const q = ctx.url.searchParams;
    const role = q.get('role') || null;
    if (role && !['author', 'artist', 'staff', 'publisher'].includes(role)) throw new HttpError(400, 'role is author, artist, staff or publisher');
    const sort = q.get('sort') === 'works' ? 'works' : 'name';
    const limit = int(q.get('limit'), 'limit', { min: 1, max: 500, fallback: 100 });
    const offset = int(q.get('offset'), 'offset', { min: 0, max: 1_000_000, fallback: 0 });
    const all = people.list({ visible: seesSeries(ctx.user), q: q.get('q') ?? '', role: role as PeopleRole | null, sort });
    return { total: all.length, people: all.slice(offset, offset + limit) };
  });

  /** Somebody visible to this user: credited on a series they may see. */
  function personOr404(user: User, id: number) {
    const r = people.row(id);
    const sees = seesSeries(user);
    if (!r || !people.credits(id).some((c) => sees(c.series_id))) throw new HttpError(404, msg('Nobody by that id'));
    return r;
  }

  /**
   * A person's page. It never waits for another site unless asked to: `?wait=` (seconds, at most 25)
   * holds the answer until their first details arrive, for the app's second request when the first said
   * "pending" (1.13.0). Without it (apps before 1.13.0): three seconds at most.
   */
  router.get('/api/people/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    personOr404(ctx.user, id);
    const wait = ctx.url.searchParams.get('wait');
    // `ahead`: the app fetches the page before anybody opens it, so its look-up stands behind the ones somebody waits for
    await people.ensure(id, wait === null ? 3_000 : int(wait, 'wait', { min: 0, max: 25 }) * 1000, ctx.url.searchParams.get('ahead') === '1' ? 'soon' : 'now');
    const r = people.row(id)!;
    const sees = seesSeries(ctx.user);
    const hide = hides(ctx.user);
    const credits = people.credits(id).filter((c) => sees(c.series_id));
    const roles = new Map<number, string[]>();
    for (const c of credits) {
      const list = roles.get(c.series_id) ?? [];
      if (!list.includes(c.role)) list.push(c.role);
      roles.set(c.series_id, list);
    }
    const ids = [...roles.keys()];
    const progress = progressMap(db, ctx.user.id, ids);
    const shelf = shelfIds(db, ctx.user.id);
    const statuses = shelfStatuses(db, ctx.user.id);
    const d = people.details(r);
    const onServer = new Map<string, number>();
    const works: Record<string, unknown>[] = ids.map((sid) => {
      const s = library.seriesById(sid)!;
      const m = metadata.row(sid);
      const md = metadata.data(sid);
      if (m?.anilist_id) onServer.set(`al:${m.anilist_id}`, sid);
      if (m?.mangaupdates_id) onServer.set(`mu:${m.mangaupdates_id}`, sid);
      onServer.set(`t:${nameKey(s.title)}`, sid);
      const c = card(s, progress, shelf, statuses);
      return {
        series_id: sid,
        title: s.title,
        date: md?.start_date ?? s.year ?? null,
        roles: roles.get(sid)!,
        type: s.type,
        format: null,
        status: s.status,
        cover: s.cover,
        poster: s.poster,
        image: null,
        url: null,
        adult: !!s.adult,
        chapters: c.chapters,
        unread: c.unread,
        in_library: c.in_library,
        my_status: c.my_status,
      };
    });
    (d?.works ?? []).forEach((w, i) => {
      if (hide && w.adult) return;
      const sid =
        (w.anilist_id && onServer.get(`al:${w.anilist_id}`)) ||
        (w.mangaupdates_id && onServer.get(`mu:${w.mangaupdates_id}`)) ||
        onServer.get(`t:${nameKey(w.title)}`);
      if (sid) {
        // the same work: what the site knows fills in a date and roles the series doesn't have
        const mine = works.find((x) => x.series_id === sid)!;
        mine.date ??= w.date;
        return;
      }
      works.push({
        series_id: null,
        title: w.title,
        date: w.date,
        roles: w.roles,
        type: w.country ? (({ KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua', HK: 'Manhua', JP: 'Manga' } as Record<string, string>)[w.country] ?? null) : null,
        format: w.format,
        status: w.status,
        cover: null,
        poster: null,
        image: w.image ? `/api/people/${id}/art/work-${i}?v=${artVersion(w.image)}${sizesHint(w.image)}` : null,
        url: w.url,
        adult: w.adult,
      });
    });
    // oldest first; works without a date at the end, A to Z
    const when = (w: Record<string, unknown>) => (typeof w.date === 'string' && w.date ? w.date : '9999');
    works.sort((a, b) => when(a).localeCompare(when(b)) || String(a.title).localeCompare(String(b.title)));
    const brief = people.briefOf(id, sees);
    return {
      ...(brief ?? {
        id,
        name: r.name,
        native: r.native,
        kind: r.kind,
        roles: [],
        author: false,
        artist: false,
        works: ids.length,
        image: people.pictureOf(r),
      }),
      alt_names: d?.alt_names ?? [],
      description: d?.description ?? null,
      born: d?.born ?? null,
      died: d?.died ?? null,
      hometown: d?.hometown ?? null,
      years_active: d?.years_active ?? null,
      occupations: d?.occupations ?? [],
      company_type: d?.company_type ?? null,
      links: d?.links ?? [],
      works_total: d?.works_total ?? null,
      details: people.state(r),
      works,
    };
  });

  router.get('/api/people/:id/picture', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    personOr404(ctx.user, id);
    const img = await people.image(id, 'picture', sizeOf(ctx));
    if (!img) throw new HttpError(404, msg('No picture'));
    return sendKept(ctx, img);
  });

  router.get('/api/people/:id/art/:name', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!/^work-\d{1,3}$/.test(ctx.params.name)) throw new HttpError(404, msg('No such picture'));
    personOr404(ctx.user, id);
    const img = await people.image(id, ctx.params.name, sizeOf(ctx));
    if (!img) throw new HttpError(404, msg('No such picture'));
    return sendKept(ctx, img);
  });

  router.put('/api/shelf/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const series = seriesOr404(ctx.user, id);
    // Plan to read, or Reading (Completed) when some (all) of it is read already
    const status = derivedStatus(series, progressMap(db, ctx.user.id, [id]));
    db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)').run(ctx.user.id, id, new Date().toISOString(), status);
    const row = db.prepare('SELECT added_at, status FROM shelf WHERE user_id = ? AND series_id = ?').get(ctx.user.id, id) as {
      added_at: string;
      status: string | null;
    };
    lists.schedule(ctx.user.id, id, 'added');
    return { series_id: id, in_library: true, added_at: row.added_at, my_status: row.status ?? status };
  });

  /** The reader's own status for a series, set by hand; puts it in My library when it isn't there. */
  router.put('/api/shelf/:id/status', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    if (!isShelfStatus(body.status)) throw new HttpError(400, 'status is reading, planning, completed, paused or dropped');
    const was = shelfIds(db, ctx.user.id).has(id);
    setShelfStatus(db, ctx.user.id, id, body.status);
    lists.schedule(ctx.user.id, id, was ? 'status' : 'added');
    const row = db.prepare('SELECT added_at FROM shelf WHERE user_id = ? AND series_id = ?').get(ctx.user.id, id) as { added_at: string };
    return { series_id: id, in_library: true, added_at: row.added_at, my_status: body.status };
  });

  router.delete('/api/shelf/:id', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    const gone = db.prepare('DELETE FROM shelf WHERE user_id = ? AND series_id = ?').run(ctx.user.id, id).changes;
    if (gone) lists.schedule(ctx.user.id, id, 'removed');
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
    // somebody is looking at this series: its pictures and the pages of its people are made ready (1.13.0)
    if (opts.metadataBackground) {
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
    return {
      ...d,
      ...card(s, progress, shelf, shelfStatuses(db, ctx.user.id)),
      credits: people.forSeries(id, seesSeries(ctx.user)),
      total_chapters: Math.max(s.chapter_list.length, s.latest_chapter ? Math.floor(s.latest_chapter) : 0),
      my_rating: lists.rating(ctx.user.id, id),
      tags: d.tags.filter((t) => !(hide && t.adult)).map(({ adult: _a, ...t }) => t),
      relations: d.relations.filter((r) => !(hide && (r.adult || (r.series_id !== null && adultIds.has(r.series_id))))).map(({ adult: _a, ...r }) => r),
      chapter_list: s.chapter_list.map((c) => ({ ...brief(c, progress)!, pages: c.pages, published_at: c.published_at })),
    };
  });

  router.get('/api/series/:id/cover', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const cache = 'private, max-age=3600';
    // a smaller copy (1.25.0): `?size=s|m|l`, 100, 230 or 480 pixels wide
    const size = ctx.url.searchParams.get('size');
    if (size === 's' || size === 'm' || size === 'l') {
      const src = coverSource(id);
      if (!src) throw new HttpError(404, msg('No cover yet'));
      const got = await shrinker.get(src.key, src.type, { width: COVER_WIDTH[size], quality: COVER_QUALITY, cover: true }, src.read, 'cover');
      if (got !== 'original') {
        const sent = await sendFile(ctx, got.path, got.type, cache, `"c${id}-${size}-${got.key}"`);
        if (sent) return sent;
      }
    }
    const c = library.cover(id);
    if (!c) throw new HttpError(404, msg('No cover yet'));
    if ('path' in c) {
      const file = await openFile(c.path);
      if (!file) throw new HttpError(404, msg('No cover yet'));
      const etag = `"c${id}-${file.size}-${Math.floor(file.mtimeMs)}"`;
      if (ctx.req.headers['if-none-match'] === etag) {
        await file.handle.close();
        return sendBytes(ctx, Buffer.alloc(0), imageType(c.name), cache, etag);
      }
      ctx.res.writeHead(200, { 'Content-Type': imageType(c.name), 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag });
      pipeFile(ctx.res, file);
      return HANDLED;
    }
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
    /** Book asks (1.8.0): { author, foreign_author_id } as JSON. */
    extra: string | null;
  };

  /** Book asks are kept as indexer "chaptarr-ebook" or "chaptarr-audiobook". */
  const bookKindOf = (r: Pick<RequestRow, 'indexer'>): 'ebook' | 'audiobook' | null =>
    r.indexer === 'chaptarr-ebook' ? 'ebook' : r.indexer === 'chaptarr-audiobook' ? 'audiobook' : null;
  const foldTitle = (s: string | null | undefined) =>
    (s ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  /** A book here with this title and format (and author, when known), for book asks that came in. */
  function bookHere(title: string, kind: 'ebook' | 'audiobook', author: string | null, user: User): number | null {
    const t = foldTitle(title);
    const a = foldTitle(author);
    const hit = books.all().find((b) => b.kind === kind && foldTitle(b.title) === t && (!a || !b.authors.length || b.authors.some((x) => foldTitle(x) === a)));
    return hit && !(hit.adult && hides(user)) ? hit.id : null;
  }

  /** How an id on a metadata site is looked up: "mangadex:<id>". */
  const siteKey = (indexer: string, id: string | number) => `${indexer}:${String(id).toLowerCase()}`;

  /**
   * Library series by their id on a metadata site (MangaUpdates, MangaDex, and whatever else manhua.json
   * names: PornhwaDB), and by ManhuaScraper's id (from manhua.json).
   */
  function libraryLookups() {
    const bySite = new Map<string, number>();
    for (const x of library.seriesIds()) {
      if (x.ids.mangaupdates) bySite.set(siteKey('mangaupdates', x.ids.mangaupdates), x.id);
      if (x.ids.mangadex) bySite.set(siteKey('mangadex', x.ids.mangadex), x.id);
    }
    const byScraper = new Map<number, number>();
    for (const x of library.allSeries()) {
      const side = library.seriesFiles(x.id)?.sidecar;
      const sid = side?.scraper?.series_id;
      if (typeof sid === 'number') byScraper.set(sid, x.id);
      for (const [site, id] of Object.entries((side?.ids ?? {}) as Record<string, unknown>)) {
        if ((typeof id !== 'string' && typeof id !== 'number') || id === '') continue;
        const key = siteKey(site, id);
        if (!bySite.has(key)) bySite.set(key, x.id);
      }
    }
    return { bySite, byScraper };
  }
  type Lookups = ReturnType<typeof libraryLookups>;

  function requestJson(r: RequestRow, user: User, look: Lookups, names: Map<number, string>) {
    const kind = bookKindOf(r);
    // the series it became: by its id on the site, else by the id ManhuaScraper gave it when it was added
    const sid = kind
      ? null
      : (look.bySite.get(siteKey(r.indexer, r.indexer_id)) ?? (r.scraper_series_id !== null ? look.byScraper.get(r.scraper_series_id) : undefined) ?? null);
    const s = sid !== null ? library.seriesById(sid) : null;
    const extra = kind ? (JSON.parse(r.extra ?? '{}') as { author?: string | null }) : {};
    const bookId = kind ? bookHere(r.title, kind, extra.author ?? null, user) : null;
    return {
      kind: kind ?? 'comics',
      author: extra.author ?? null,
      book_id: bookId,
      id: r.id,
      indexer: r.indexer,
      indexer_id: r.indexer_id,
      title: r.title,
      cover: r.cover,
      year: r.year,
      type: r.type,
      adult: !!r.adult,
      status: (s && s.chapter_list.length) || bookId !== null ? 'available' : r.status,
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
    const look = libraryLookups();
    return rows.filter((r) => !(r.adult && hides(user) && r.user_id !== user.id)).map((r) => requestJson(r, user, look, names));
  }

  async function approve(r: RequestRow, by: User): Promise<void> {
    const kind = bookKindOf(r);
    if (kind) {
      const extra = JSON.parse(r.extra ?? '{}') as { author?: string | null; foreign_author_id?: string | null };
      const bookId = await chaptarr.request({
        foreignBookId: r.indexer_id,
        title: r.title,
        author: extra.author ?? null,
        foreignAuthorId: extra.foreign_author_id ?? null,
        kind,
      });
      db.prepare("UPDATE requests SET status = 'approved', scraper_series_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(
        bookId,
        by.id,
        nowIso(),
        r.id,
      );
      return;
    }
    const added = await scraper.addSeries(r.indexer, r.indexer_id);
    db.prepare("UPDATE requests SET status = 'approved', scraper_series_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(
      added.id,
      by.id,
      nowIso(),
      r.id,
    );
  }

  /** What ManhuaReader finds on MangaUpdates by itself, in the shape of ManhuaScraper's search results. */
  async function ownSearch(q: string): Promise<ScraperFound[]> {
    let found: Awaited<ReturnType<typeof metadata.search>>;
    try {
      found = (await metadata.search(q)).filter((c) => c.site === 'mangaupdates');
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
    return found.map((c) => ({
      indexer: 'mangaupdates',
      indexer_id: String(c.id),
      title: c.title,
      alt_titles: c.alt_titles,
      year: c.year,
      type: c.type,
      cover: c.cover,
      cover_proxied: false,
      url: c.url,
      description: null,
      latest_chapter: null,
      adult: c.adult,
      library_id: null,
    }));
  }

  /** A search result as the apps get it: where it stands (in the library, asked for, downloading). */
  function foundJson(f: FoundSeries, user: User, look: Lookups, asked: Map<string, RequestRow>) {
    const hide = hides(user);
    const ids = [{ indexer: f.indexer, indexer_id: f.indexer_id }, ...f.others];
    let sid: number | null = null;
    for (const x of ids) sid ??= look.bySite.get(siteKey(x.indexer, x.indexer_id)) ?? null;
    if (sid === null && f.library_id !== null) sid = look.byScraper.get(f.library_id) ?? null;
    const s = sid !== null ? library.seriesById(sid) : null;
    let req: RequestRow | undefined;
    for (const x of ids) req ??= asked.get(siteKey(x.indexer, x.indexer_id));
    return {
      indexer: f.indexer,
      indexer_id: f.indexer_id,
      title: f.title,
      alt_titles: f.alt_titles,
      year: f.year,
      type: f.type,
      // a picture its site only shows on its own pages comes through this server (and ManhuaScraper)
      cover: f.cover && f.cover_proxied ? proxiedCover(f.indexer, f.cover) : f.cover,
      adult: f.adult,
      url: f.url ?? '',
      /** Where it was found, and where else (names of the sites). */
      source: f.source,
      also: f.others.map((x) => x.source),
      description: f.description,
      latest_chapter: f.latest_chapter,
      series_id: s && !(s.adult && hide) ? s.id : null,
      /** ManhuaScraper has it already (it is downloading, or waiting for chapters) but it isn't readable here yet. */
      in_scraper: f.library_id !== null,
      request: req ? { id: req.id, status: req.status, mine: req.user_id === user.id } : null,
    };
  }

  function seriesAsks(): Map<string, RequestRow> {
    const rows = db.prepare("SELECT * FROM requests WHERE indexer NOT LIKE 'chaptarr-%'").all() as RequestRow[];
    return new Map(rows.map((r) => [siteKey(r.indexer, r.indexer_id), r]));
  }

  /**
   * Search for a series to ask for; says what is in the library or asked for already.
   *
   * `?sources=all` (1.18.0): every metadata site ManhuaScraper uses, as one list, with the sites that
   * were asked: `{ results, sources: [{ key, name, ok, found }], own }`. A site that doesn't answer is
   * left out (`ok` false) and the rest still shows. When ManhuaScraper itself doesn't answer, this
   * server searches MangaUpdates on its own (`own` true): a reader can still ask, the admin's yes waits
   * for ManhuaScraper. Without the parameter (apps before 1.18.0, which only send MangaUpdates ids):
   * MangaUpdates alone, as a list.
   */
  router.get('/api/discover', 'user', async (ctx) => {
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) throw new HttpError(400, msg('Type at least two letters'));
    const hide = hides(ctx.user);
    const all = ctx.url.searchParams.get('sources') === 'all';
    if (!all) {
      const found = mergeFound(q, [{ indexer: { key: 'mangaupdates', name: 'MangaUpdates' }, found: await ownSearch(q) }]);
      const look = libraryLookups();
      const asked = seriesAsks();
      return found.filter((f) => !(hide && f.adult)).map((f) => foundJson(f, ctx.user, look, asked));
    }
    if (!scraper.configured) throw new HttpError(503, msg('Asking for series needs ManhuaScraper. An admin can connect it in Settings.'));
    let sites: { key: string; name: string }[] | null = null;
    try {
      sites = await scraper.indexers();
    } catch {
      // ManhuaScraper is away: MangaUpdates on our own, below
    }
    let lists: { indexer: { key: string; name: string }; found: ScraperFound[] }[];
    let sources: { key: string; name: string; ok: boolean; found: number }[];
    if (sites) {
      const answers = await Promise.allSettled(sites.map((x) => scraper.search(q, x.key)));
      lists = [];
      sources = [];
      answers.forEach((a, i) => {
        // a pasted link is answered by the site it belongs to, whichever one was asked: count each result once
        const found = a.status === 'fulfilled' ? a.value.filter((f) => f.indexer === sites![i].key || !sites!.some((x) => x.key === f.indexer)) : [];
        const shown = found.filter((f) => !(hide && f.adult));
        lists.push({ indexer: sites![i], found: shown });
        sources.push({ ...sites![i], ok: a.status === 'fulfilled', found: shown.length });
      });
      if (!sources.some((x) => x.ok)) {
        const why = answers.find((a) => a.status === 'rejected') as PromiseRejectedResult | undefined;
        throw new HttpError(502, (why?.reason as Error)?.message || "ManhuaScraper's search did not answer");
      }
    } else {
      const found = (await ownSearch(q)).filter((f) => !(hide && f.adult));
      const site = { key: 'mangaupdates', name: 'MangaUpdates' };
      lists = [{ indexer: site, found }];
      sources = [{ ...site, ok: true, found: found.length }];
    }
    const look = libraryLookups();
    const asked = seriesAsks();
    return { results: mergeFound(q, lists).map((f) => foundJson(f, ctx.user, look, asked)), sources, own: !sites };
  });

  /** Signs what this server hands out as a proxied cover, so only those go to ManhuaScraper (1.34.0). */
  function coverSignature(indexer: string, url: string): string {
    let secret = settings.get('cover_link_secret');
    if (!secret) {
      secret = randomBytes(32).toString('base64url');
      settings.set('cover_link_secret', secret);
    }
    return createHmac('sha256', secret).update(`${indexer}\n${url}`).digest('base64url').slice(0, 22);
  }

  function proxiedCover(indexer: string, url: string): string {
    return `/api/discover/cover?indexer=${encodeURIComponent(indexer)}&url=${encodeURIComponent(url)}&sig=${coverSignature(indexer, url)}`;
  }

  /** The picture sites whose covers asks made before 1.34.0 kept (unsigned): still passed on. */
  const COVER_HOSTS = /(^|\.)(mangadex\.org|mangadex\.network|mangaupdates\.com|anilist\.co)$/i;

  /**
   * A search result's picture, for sites that only show theirs on their own pages (MangaDex): ManhuaScraper
   * fetches it. Only for addresses this server handed out (signed), or on the known cover sites.
   */
  router.get('/api/discover/cover', 'media', async (ctx) => {
    const indexer = ctx.url.searchParams.get('indexer') ?? '';
    const url = ctx.url.searchParams.get('url') ?? '';
    if (!INDEXER_KEY.test(indexer) || !/^https:\/\/[^\s]{1,900}$/i.test(url) || !scraper.configured) throw new HttpError(404, msg('No such picture'));
    const sig = ctx.url.searchParams.get('sig') ?? '';
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      // not an address
    }
    if (!(sig && sameSecret(sig, coverSignature(indexer, url))) && !COVER_HOSTS.test(host)) throw new HttpError(404, msg('No such picture'));
    const pic = await scraper.image(indexer, url);
    return sendBytes(ctx, pic.data, pic.type, 'private, max-age=604800');
  });

  /** Search Chaptarr for a book or audiobook to ask for (1.8.0); says what is here or asked for already. */
  router.get('/api/discover/books', 'user', async (ctx) => {
    if (!chaptarr.configured) throw new HttpError(503, msg('Asking for books needs Chaptarr. An admin can connect it in Settings.'));
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) throw new HttpError(400, msg('Type at least two letters'));
    const kind = ctx.url.searchParams.get('kind') === 'audiobook' ? 'audiobook' : 'ebook';
    const found = await chaptarr.lookup(q);
    const asked = new Map((db.prepare('SELECT * FROM requests WHERE indexer = ?').all(`chaptarr-${kind}`) as RequestRow[]).map((r) => [r.indexer_id, r]));
    return found.map((c) => {
      const req = asked.get(c.foreign_book_id);
      return {
        indexer: `chaptarr-${kind}`,
        indexer_id: c.foreign_book_id,
        kind,
        title: c.title,
        author: c.author,
        foreign_author_id: c.foreign_author_id,
        year: c.year,
        type: kind === 'audiobook' ? 'Audiobook' : 'Book',
        cover: c.cover,
        overview: c.overview,
        adult: false,
        series_id: null,
        book_id: bookHere(c.title, kind, c.author, ctx.user),
        request: req ? { id: req.id, status: req.status, mine: req.user_id === ctx.user.id } : null,
      };
    });
  });

  /**
   * The asks, and what can be asked for: series (`connected`: ManhuaScraper is there) and books (`books`:
   * Chaptarr is). `sources` (1.18.0): the metadata sites a series search looks on, as ManhuaScraper names
   * them; empty when it doesn't answer within a moment (the page never waits long for it).
   */
  router.get('/api/requests', 'user', async (ctx) => {
    let sources: { key: string; name: string }[] = [];
    if (scraper.configured) {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<null>((ok) => (timer = setTimeout(() => ok(null), 1_500)));
      sources = (await Promise.race([scraper.indexers().catch(() => null), late])) ?? [];
      clearTimeout(timer);
    }
    return { connected: scraper.configured, books: chaptarr.configured, sources, requests: requestsFor(ctx.user) };
  });

  router.post('/api/requests', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    const indexer = body.indexer === undefined ? 'mangaupdates' : (str(body.indexer, 'indexer') ?? '');
    const forBooks = indexer === 'chaptarr-ebook' || indexer === 'chaptarr-audiobook';
    // a series: any metadata site ManhuaScraper uses (it says no itself to one it doesn't know)
    if (!forBooks && (!INDEXER_KEY.test(indexer) || indexer.startsWith('chaptarr')))
      throw new HttpError(400, 'indexer is a metadata site of ManhuaScraper (mangaupdates, mangadex, …), chaptarr-ebook or chaptarr-audiobook');
    if (forBooks && !chaptarr.configured) throw new HttpError(503, msg('Asking for books needs Chaptarr. An admin can connect it in Settings.'));
    if (!forBooks && !scraper.configured) throw new HttpError(503, msg('Requests need ManhuaScraper. An admin can connect it in Settings.'));
    const indexerId = String(body.indexer_id ?? '').trim();
    if (!(forBooks ? /^[\w:.-]{1,100}$/ : /^[\w-]{1,64}$/).test(indexerId)) throw new HttpError(400, 'indexer_id is missing');
    const title = (str(body.title, 'title') ?? '').trim().slice(0, 300);
    if (!title) throw new HttpError(400, 'title is missing');
    const adult = bool(body.adult, 'adult') ?? false;
    if (adult && !maySeeAdult(ctx.user)) throw new HttpError(403, msg('This account can not ask for 18+ series'));
    const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const old = db.prepare('SELECT * FROM requests WHERE indexer = ? AND indexer_id = ?').get(indexer, indexerId) as RequestRow | undefined;
    if (old && old.status !== 'denied') {
      const what = forBooks ? (indexer === 'chaptarr-audiobook' ? 'audiobook' : 'book') : 'series';
      throw new HttpError(409, old.status === 'approved'
            ? msg(what === 'series' ? 'This series was added already' : what === 'book' ? 'This book was added already' : 'This audiobook was added already')
            : msg(what === 'series' ? 'Someone asked for this series already' : what === 'book' ? 'Someone asked for this book already' : 'Someone asked for this audiobook already'));
    }
    if (old) db.prepare('DELETE FROM requests WHERE id = ?').run(old.id); // asked again after a no
    const res = db
      .prepare(
        'INSERT INTO requests (user_id, indexer, indexer_id, title, cover, year, type, note, adult, created_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        ctx.user.id,
        indexer,
        indexerId,
        title,
        text(body.cover, 1000),
        text(body.year, 10),
        forBooks ? (indexer === 'chaptarr-audiobook' ? 'Audiobook' : 'Book') : text(body.type, 40),
        text(body.note, 500),
        adult ? 1 : 0,
        nowIso(),
        forBooks ? JSON.stringify({ author: text(body.author, 300), foreign_author_id: text(body.foreign_author_id, 100) }) : null,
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
    if (!r) throw new HttpError(404, msg('Request not found'));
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
    if (!r || (r.user_id !== ctx.user.id && ctx.user.role !== 'admin')) throw new HttpError(404, msg('Request not found'));
    if (r.status === 'approved' && ctx.user.role !== 'admin') throw new HttpError(400, msg('It was added already'));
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

  // ------------------------------------------------------------------ For you: Discover picked for each reader (1.23.0)

  /** Moods that may be guessed for this reader: Spicy only for those who see 18+. */
  const moodsFor = (u: User) => MOODS.filter((m) => !m.adult || !hides(u));

  /** The series and books this reader may see, as For you's items (their traits: genres, tags, staff, authors ...). */
  function forYouItems(u: User): Item[] {
    const hide = hides(u);
    const out: Item[] = [];
    for (const s of visibleSeries(u)) {
      if (!s.chapter_list.length) continue;
      const d = metadata.data(s.id);
      const traits: Trait[] = [];
      for (const g of new Set(s.genres.map((g) => g.trim()).filter(Boolean))) traits.push({ key: `g:${g.toLowerCase()}`, label: g, w: 1, kind: 'genre' });
      for (const t of d?.tags ?? []) {
        if (t.spoiler || (hide && t.adult) || (t.rank !== null && t.rank < 40)) continue;
        if (s.genres.some((g) => g.toLowerCase() === t.name.toLowerCase())) continue;
        traits.push({ key: `g:${t.name.toLowerCase()}`, label: t.name, w: 0.7, kind: 'tag' });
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
      for (const g of new Set(b.genres.map((g) => g.trim()).filter(Boolean))) traits.push({ key: `g:${g.toLowerCase()}`, label: g, w: 1, kind: 'genre' });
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
  router.get('/api/for-you', 'user', (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 1000, fallback: 20 });
    const raw = ctx.url.searchParams.get('today') ?? '';
    const today = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : new Date().toISOString().slice(0, 10);
    const { touches, signals } = forYouTouches(ctx.user);
    return forYou({ items: forYouItems(ctx.user), touches, signals, moods: moodsFor(ctx.user), today, limit, say: sayIn(requestLanguage(ctx.req)) });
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

  // ------------------------------------------------------------------ the reader's own lists (AniList, MyAnimeList) and ratings

  // `:service` in these addresses is a site ("anilist", "mal": the reader's first account there, which is all
  // apps from before 1.19.0 know) or the id of one linked account ("7"), now that a site can be linked more than once.
  const serviceOf = (ctx: Ctx): ServiceKey => lists.service(ctx.params.service).key;
  /** The linked account an address means; 404 when the site isn't linked. */
  const linkOf = (ctx: Ctx): TrackerRow => {
    const { key, link } = lists.resolve(ctx.user.id, ctx.params.service);
    if (!link) throw new HttpError(404, msg('{name} isn\'t linked', { name: lists.services[key].name }));
    return link;
  };
  /** `?accounts=1`: every linked account (1.19.0 apps); without it, one row per site as before. */
  const everyAccount = (ctx: Ctx) => ['1', 'true'].includes(ctx.url.searchParams.get('accounts') ?? '');
  const contentIn = (v: unknown): Content | undefined => {
    if (v === undefined || v === null) return undefined;
    if (!(CONTENTS as unknown[]).includes(v)) throw new HttpError(400, `content is one of ${CONTENTS.join(', ')}`);
    return v as Content;
  };

  /** One linked account, or (row null) a site the reader hasn't linked. */
  function listJson(k: ServiceKey, row: TrackerRow | null, accounts = row ? 1 : 0) {
    const svc = lists.services[k];
    const content = row ? contentOf(row) : 'all';
    const counts = row
      ? (db
          .prepare(
            `SELECT COUNT(*) AS entries, SUM(series_id IS NOT NULL) AS matched FROM tracker_entries
             WHERE tracker_id = ? AND remote_id > 0 AND status IS NOT NULL AND (? = 'all' OR adult = (? = 'adult'))`,
          )
          .get(row.id, content, content) as { entries: number; matched: number | null })
      : null;
    return {
      /** The linked account's id, for the addresses below (null: not linked) (1.19.0). */
      id: row?.id ?? null,
      service: k,
      name: svc.name,
      available: !!lists.client(k),
      /** The site can't send the reader back here by itself: they paste the address or code (1.2.1). */
      paste: lists.pasteMode(k),
      linked: !!row,
      account: row?.remote_name ?? null,
      /** How many accounts of this site the reader linked (1.19.0). */
      accounts,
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
      /** What syncs with this account: "all", "safe" (18+ series left out) or "adult" (18+ series only) (1.19.0). */
      content,
      sync_adult: row ? !!row.sync_adult : true,
    };
  }
  const DEFAULT_IMPORT: Status[] = ['reading', 'planning', 'completed', 'paused'];

  /** The reader's lists: every linked account (`all`), or one row per site, its first account. */
  function listsJson(user: User, all: boolean) {
    const mine = lists.links(user.id);
    return SERVICES.flatMap((k) => {
      const of = mine.filter((r) => r.service === k);
      if (!of.length) return [listJson(k, null)];
      return (all ? of : of.slice(0, 1)).map((row) => listJson(k, row, of.length));
    });
  }
  /** One account after a change (or what its site is left with once it is unlinked). */
  const oneJson = (user: User, k: ServiceKey, id: number | null) => {
    const of = lists.links(user.id).filter((r) => r.service === k);
    const row = (id === null ? undefined : of.find((r) => r.id === id)) ?? of[0] ?? null;
    return listJson(k, row, of.length);
  };

  router.get('/api/lists', 'user', (ctx) => listsJson(ctx.user, everyAccount(ctx)));

  /** Starts linking an account of a site: the first, another one, or one whose sign-in ended. */
  router.post('/api/lists/:service/link', 'user', async (ctx) => {
    const k = lists.resolve(ctx.user.id, ctx.params.service).key;
    const body = await readJson(ctx.req);
    if (!publicBase(ctx.req) && !lists.registered(k))
      throw new HttpError(400, msg('An admin has to save the public address first (Settings › Admin › Security), or the redirect URL registered on the site.'));
    const started = lists.start(ctx.user.id, k, redirectUrl(ctx.req, k), body.web === true, contentIn(body.content));
    // the browser that starts linking keeps this; the site sends it back to the callback (1.34.0)
    ctx.res.setHeader('Set-Cookie', linkCookie(ctx, k, started.bind, 15 * 60));
    return { url: started.url, paste: started.paste, redirect: started.redirect };
  });

  /** The cookie that ties a list sign-in to the browser that started it: only sent back to /api/lists. */
  function linkCookie(ctx: Ctx, k: ServiceKey, value: string, maxAge: number): string {
    return `mr_link_${k}=${value}; Path=/api/lists; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${ctx.origin.https ? '; Secure' : ''}`;
  }

  function cookie(req: IncomingMessage, name: string): string | null {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
    }
    return null;
  }

  const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

  /** The small page the list site's callback shows in the browser. */
  function listPage(ctx: Ctx, lang: string, status: number, mark: '●' | '○' | '?', title: string, body: string): typeof HANDLED {
    const say = sayIn(lang);
    const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4efe6;color:#1d1b18;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}
main{max-width:420px}h1{font-size:22px;margin:0 0 8px}.mark{color:${mark === '○' ? '#6b6359' : '#d3381c'};font-size:28px}a{color:#d3381c}button{font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#d3381c;color:#fff;cursor:pointer}</style></head>
<body><main><div class="mark">${mark}</div><h1>${esc(title)}</h1>${body}<p><a href="manhuareader://settings">${esc(say('Open ManhuaReader'))}</a> · <a href="/settings">${esc(say('Open it here'))}</a></p></main></body></html>`;
    ctx.res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    });
    ctx.res.end(html);
    return HANDLED;
  }

  /** What a linked (or refused) sign-in shows: the web app goes back to its settings, other browsers get a page. */
  function linkedPage(ctx: Ctx, k: ServiceKey, done: { account: { name: string }; again: boolean; web: boolean } | null, error: unknown) {
    const name = lists.services[k].name;
    const lang = requestLanguage(ctx.req);
    const say = sayIn(lang);
    let title: string;
    let text: string;
    if (done) {
      title = done.again ? say('{account} was linked already', { account: done.account.name }) : say('{name} is linked', { name });
      text = done.again
        ? say(
            'You are signed in to {name} as {account}, which ManhuaReader already has. To link another account, sign out on {name}, sign in as the other one, then link again from ManhuaReader.',
            { name, account: done.account.name },
          )
        : say('Signed in as {account}. ManhuaReader brings your list over now. You can close this page and go back to ManhuaReader.', { account: done.account.name });
    } else {
      title = say("{name} isn't linked", { name });
      text = error instanceof HttpError ? error.text(ctx.req) : say('Something went wrong. Try again from ManhuaReader.');
      if (!(error instanceof HttpError)) console.error(error);
    }
    ctx.res.setHeader('Set-Cookie', linkCookie(ctx, k, '', 0));
    if (done?.web) {
      const back = done ? `&account=${encodeURIComponent(done.account.name)}${done.again ? '&again=1' : ''}` : '';
      ctx.res.writeHead(302, { Location: `/settings/lists?list=${k}&linked=${done ? 1 : 0}${back}`, 'Cache-Control': 'no-store' });
      ctx.res.end();
      return HANDLED;
    }
    return listPage(ctx, lang, done ? 200 : 400, done ? '●' : '○', title, `<p>${esc(text)}</p>`);
  }

  /** The reader pastes what the site gave them: the address it sent them to, the code, or AniList's token. */
  router.post('/api/lists/:service/finish', 'user', async (ctx) => {
    const k = lists.resolve(ctx.user.id, ctx.params.service).key;
    const body = await readJson(ctx.req);
    const done = await lists.finishPasted(ctx.user.id, k, str(body.input, 'input') ?? '', contentIn(body.content));
    return { ...oneJson(ctx.user, k, done.id), again: done.again };
  });

  // The list site sends the reader's browser back here; the state says whose account it is.
  router.get('/api/lists/:service/callback', 'open', async (ctx) => {
    const k = serviceOf(ctx);
    const name = lists.services[k].name;
    const q = ctx.url.searchParams;
    const pending = q.get('state') ?? '';
    try {
      if (q.get('error'))
        throw new HttpError(
          400,
          q.get('error') === 'access_denied' ? msg("You didn't allow ManhuaReader on {name}.", { name }) : msg('{name} said: {error}', { name, error: q.get('error_description') ?? q.get('error') }),
        );
      const code = q.get('code');
      if (!code) throw new HttpError(400, msg('{name} sent no code back.', { name }));
      const done = await lists.finish(k, code, pending, cookie(ctx.req, `mr_link_${k}`));
      if (!('confirm' in done)) return linkedPage(ctx, k, done, null);
      // Another browser came back than the one that started (the app opened the phone's browser, or
      // somebody was sent a stranger's link): the reader says whose ManhuaReader account it goes to.
      const who = accounts.get(done.confirm.userId)?.username ?? '?';
      const lang = requestLanguage(ctx.req);
      const title = tr(lang, 'Link {name} to ManhuaReader?', { name });
      const body = `<p>${esc(tr(lang, 'Your {name} account {account} will be linked to the ManhuaReader account {who}. ManhuaReader can then read and change your list on {name}.', { name, account: done.confirm.account.name, who }))}</p>
<p>${esc(tr(lang, 'Only go on if you started this from ManhuaReader just now and {who} is your account. Otherwise close this page.', { who }))}</p>
<form method="post" action="/api/lists/${k}/confirm"><input type="hidden" name="state" value="${esc(pending)}"><input type="hidden" name="nonce" value="${esc(done.confirm.nonce)}"><button type="submit">${esc(tr(lang, 'Link to {who}', { who }))}</button></form>`;
      return listPage(ctx, lang, 200, '?', title, body);
    } catch (e) {
      return linkedPage(ctx, k, null, e);
    }
  });

  /** The reader confirms a sign-in that came back to another browser (the callback's page). */
  router.post('/api/lists/:service/confirm', 'open', async (ctx) => {
    const k = serviceOf(ctx);
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(await readText(ctx.req, 4096));
    } catch (e) {
      return linkedPage(ctx, k, null, e);
    }
    try {
      return linkedPage(ctx, k, await lists.confirm(k, form.get('state') ?? '', form.get('nonce') ?? ''), null);
    } catch (e) {
      return linkedPage(ctx, k, null, e);
    }
  });

  router.delete('/api/lists/:service', 'user', (ctx) => {
    const { key, link } = lists.resolve(ctx.user.id, ctx.params.service);
    if (link) lists.unlink(link.id);
    return oneJson(ctx.user, key, null);
  });

  router.put('/api/lists/:service', 'user', async (ctx) => {
    const link = linkOf(ctx);
    const body = await readJson(ctx.req);
    let statuses: Status[] | undefined;
    if (body.import_statuses !== undefined) {
      if (!Array.isArray(body.import_statuses)) throw new HttpError(400, `import_statuses is a list of ${STATUSES.join(', ')}`);
      statuses = body.import_statuses as Status[];
    }
    lists.updateLink(link.id, {
      import_statuses: statuses,
      sync_progress: bool(body.sync_progress, 'sync_progress'),
      sync_ratings: bool(body.sync_ratings, 'sync_ratings'),
      add_to_list: bool(body.add_to_list, 'add_to_list'),
      sync_adult: bool(body.sync_adult, 'sync_adult'),
      content: contentIn(body.content),
    });
    return oneJson(ctx.user, link.service, link.id);
  });

  router.post('/api/lists/:service/sync', 'user', async (ctx) => {
    const link = linkOf(ctx);
    const summary = await lists.sync(link.id);
    return { ...oneJson(ctx.user, link.service, link.id), summary };
  });

  /** What is on the list, and which series here each entry is (null: not on this server). */
  router.get('/api/lists/:service/entries', 'user', async (ctx) => {
    const link = linkOf(ctx);
    const only = ctx.url.searchParams.get('only');
    const visible = new Map(visibleSeries(ctx.user).map((s) => [s.id, s]));
    return lists
      .entries(link.id)
      .filter((e) => e.status !== null && !leftOut(link, !!e.adult || (e.series_id !== null && !!visible.get(e.series_id)?.adult)))
      .filter((e) => (only === 'unmatched' ? e.series_id === null : only === 'matched' ? e.series_id !== null : true))
      .filter((e) => e.series_id === null || visible.has(e.series_id))
      .map((e) => ({
        remote_id: e.remote_id,
        title: e.title,
        cover: e.cover,
        url: lists.services[link.service].url(e.remote_id),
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
    return lists.search(linkOf(ctx).id, ctx.url.searchParams.get('q') ?? '');
  });

  router.get('/api/series/:id/lists', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id, everyAccount(ctx)) };
  });

  /** The reader picks the entry on a list for a series: `{"remote_id": 105398}`, or `null` for "not on this site". */
  router.put('/api/series/:id/lists/:service', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const link = linkOf(ctx);
    seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    const rid = body.remote_id === null ? null : int(body.remote_id as number, 'remote_id', { min: 1 });
    await lists.match(link.id, id, rid);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id, everyAccount(ctx)) };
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

  bookRoutes(router, { db, books, chaptarr, hides });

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
    for (const t of timers) clearInterval(t);
    lists.stop();
    metadata.stop();
    people.stop();
    void shrinker.close();
  }

  return { handle, accounts, settings, scraper, library, books, chaptarr, metadata, people, db, lists, shrinker, close, setupCode: () => setupCode };
}
