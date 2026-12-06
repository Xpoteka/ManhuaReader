/**
 * ManhuaReader's server: accounts, sign-in, reading progress, each account's library and 18+
 * choices, plus the web app. Series, chapters and pages come from ManhuaScraper's read-only content
 * API (see scraper.ts); ManhuaScraper knows nothing about readers.
 *
 * Everything the apps call is under /api (see docs/server.md). Anything else is the web app.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { Accounts, hidesAdult, maySeeAdult, MIN_PASSWORD, publicUser, type User } from './auth.ts';
import { type Db, Settings } from './db.ts';
import { bool, type Ctx, HANDLED, HttpError, int, readJson, Router, sendJson, str } from './http.ts';
import { importReaderState, type ImportSummary } from './importer.ts';
import { brief, card, finishedSince, markRead, nextUp, progressJson, progressMap, saveProgress, shelfIds } from './reading.ts';
import { ListSync } from './listsync.ts';
import { localPath, normalizeUrl, Scraper, type Series } from './scraper.ts';
import { DEFAULT_URLS, services, SERVICES, STATUSES, type ServiceKey, type Status, type TrackerUrls } from './trackers.ts';

export type AppOptions = {
  db: Db;
  version: string;
  /** The web build (dist/), or null for the API only. */
  webRoot?: string | null;
  /** Defaults until an admin saves them in Settings (MANHUASCRAPER_URL, MANHUASCRAPER_API_KEY). */
  scraperUrl?: string;
  scraperApiKey?: string;
  /** How long ManhuaScraper's library list is reused (ms). */
  cacheMs?: number;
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
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain',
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
  const scraper = new Scraper(scraperConfig, opts.cacheMs);
  const router = new Router();
  const showAdultDefault = () => settings.get('show_adult_default') === '1';
  const hides = (u: User) => hidesAdult(u, showAdultDefault());
  const lists = new ListSync({ db, settings, scraper, services: services(opts.trackerUrls ?? DEFAULT_URLS), pushDelayMs: opts.listPushDelayMs });
  let listTimer: ReturnType<typeof setInterval> | null = null;
  if (opts.listSyncEveryMs) {
    listTimer = setInterval(() => void lists.syncAll(), opts.listSyncEveryMs);
    listTimer.unref?.();
  }

  // ------------------------------------------------------------------ first start: import from ManhuaScraper 2.x

  let importing: Promise<ImportSummary | null> | null = null;
  let lastAutoImport = 0;

  async function runImport(): Promise<ImportSummary> {
    const data = await scraper.exportReaderState();
    const summary = importReaderState(db, accounts, data);
    settings.set('imported_at', summary.at);
    return summary;
  }

  /** While there is no account yet, bring over ManhuaScraper 2.x's (at most once a minute). */
  async function autoImport(): Promise<void> {
    if (accounts.count() || !scraper.configured || settings.get('imported_at') || Date.now() - lastAutoImport < 60_000) return;
    lastAutoImport = Date.now();
    importing ??= runImport().catch(() => null).finally(() => (importing = null));
    await importing;
  }

  // ------------------------------------------------------------------ server, setup, sign-in

  router.get('/api/server', 'open', async (ctx) => {
    await autoImport();
    const user = accounts.sessionUser(ctx.token);
    return { app: 'ManhuaReader', version, setup_required: accounts.count() === 0, authenticated: !!user, min_password: MIN_PASSWORD };
  });

  router.post('/api/setup', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    await autoImport();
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
    if (!accounts.count()) {
      await autoImport();
      if (!accounts.count()) throw new HttpError(409, 'Create the first account first.');
    }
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
  });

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
    const r = db.prepare('SELECT SUM(completed) AS done, MAX(updated_at) AS last FROM progress WHERE user_id = ?').get(userId) as { done: number | null; last: string | null };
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
    const fwd = (h: string) => String(req.headers[h] ?? '').split(',')[0].trim();
    const proto = fwd('x-forwarded-proto') || 'http';
    const host = fwd('x-forwarded-host') || req.headers.host || 'localhost';
    return `${proto}://${host}`;
  }
  const redirectUrl = (req: IncomingMessage | null, k: ServiceKey) => `${publicBase(req)}/api/lists/${k}/callback`;

  function settingsJson(req: IncomingMessage | null = null) {
    const c = scraperConfig();
    const summary = settings.get('import_summary');
    return {
      scraper_url: c.url,
      scraper_api_key_set: !!c.apiKey,
      scraper_api_key_hint: c.apiKey ? `…${c.apiKey.slice(-4)}` : null,
      show_adult_default: showAdultDefault(),
      last_import: summary ? (JSON.parse(summary) as ImportSummary) : null,
      public_url: settings.get('public_url') ?? '',
      lists: Object.fromEntries(
        SERVICES.map((k) => {
          const secret = settings.get(`${k}_client_secret`) ?? '';
          return [k, { client_id: settings.get(`${k}_client_id`) ?? '', client_secret_set: !!secret, ready: !!lists.client(k), redirect_url: redirectUrl(req, k) }];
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
    if (url !== undefined || key !== undefined) scraper.forget();
    const pub = str(body.public_url, 'public_url', { optional: true });
    if (pub !== undefined) settings.set('public_url', pub.trim() ? normalizeUrl(pub) : null);
    for (const k of SERVICES) {
      const id = str(body[`${k}_client_id`], `${k}_client_id`, { optional: true });
      if (id !== undefined) settings.set(`${k}_client_id`, id.trim() || null);
      const secret = str(body[`${k}_client_secret`], `${k}_client_secret`, { optional: true });
      if (secret !== undefined && secret.trim()) settings.set(`${k}_client_secret`, secret.trim());
      if (body[`${k}_client_secret`] === '' && id !== undefined && !id.trim()) settings.set(`${k}_client_secret`, null);
    }
    return settingsJson(ctx.req);
  });

  router.post('/api/settings/test', 'admin', async () => {
    scraper.forget();
    const info = await scraper.server();
    const series = await scraper.allSeries(true);
    return { ok: true, app: info.app, version: info.version, series: series.length };
  });

  router.post('/api/settings/import', 'admin', async () => runImport());

  // ------------------------------------------------------------------ the library

  /** Series this user may see, with or without downloads. */
  async function visibleSeries(user: User, fresh = false): Promise<Series[]> {
    const all = await scraper.allSeries(fresh);
    return hides(user) ? all.filter((s) => !s.adult) : all;
  }

  async function seriesOr404(user: User, id: number): Promise<Series> {
    const s = await scraper.seriesById(id);
    if (!s || (s.adult && hides(user))) throw new HttpError(404, 'Series not found');
    return s;
  }

  router.get('/api/library', 'user', async (ctx) => {
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const all = ctx.url.searchParams.get('all') === 'true';
    const series = await visibleSeries(ctx.user);
    const progress = progressMap(db, ctx.user.id);
    const shelf = shelfIds(db, ctx.user.id);
    const pick = scope === 'mine' ? series.filter((s) => shelf.has(s.id)) : series.filter((s) => all || s.chapter_list.length);
    return pick.map((s) => card(s, progress, shelf));
  });

  router.put('/api/shelf/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    await seriesOr404(ctx.user, id);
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
    const byId = new Map((await visibleSeries(ctx.user)).map((s) => [s.id, s]));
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
    const ups = await scraper.updates(hide ? Math.min(500, limit * 3) : limit, scope === 'mine' ? [...shelf] : undefined);
    const shown = ups.filter((u) => !(hide && u.adult)).slice(0, limit);
    const progress = progressMap(db, ctx.user.id, [...new Set(shown.map((u) => u.series_id))]);
    return shown.map((u) => ({
      ...brief(u, progress)!,
      series_id: u.series_id,
      series_title: u.series_title,
      cover: localPath(u.cover),
      poster: localPath(u.poster),
      downloaded_at: u.downloaded_at,
      in_library: shelf.has(u.series_id),
    }));
  });

  router.get('/api/series/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    await seriesOr404(ctx.user, id);
    const d = await scraper.seriesDetail(id);
    if (d.adult && hides(ctx.user)) throw new HttpError(404, 'Series not found');
    const hide = hides(ctx.user);
    const progress = progressMap(db, ctx.user.id, [id]);
    const shelf = shelfIds(db, ctx.user.id);
    const adultIds = new Set((await scraper.allSeries()).filter((s) => s.adult).map((s) => s.id));
    type Person = { image: string | null } & Record<string, unknown>;
    type Relation = { image: string | null; adult?: boolean; series_id: number | null } & Record<string, unknown>;
    type Tag = { adult?: boolean } & Record<string, unknown>;
    const people = (list: unknown) => ((list as Person[]) ?? []).map((p) => ({ ...p, image: localPath(p.image) }));
    const { chapter_list, banner, tags, characters, staff, relations, ...rest } = d as Series & Record<string, unknown>;
    return {
      ...rest,
      ...card(d, progress, shelf),
      my_rating: lists.rating(ctx.user.id, id),
      banner: localPath(banner as string | null),
      tags: ((tags as Tag[]) ?? []).filter((t) => !(hide && t.adult)).map(({ adult: _a, ...t }) => t),
      characters: people(characters),
      staff: people(staff),
      relations: ((relations as Relation[]) ?? [])
        .filter((r) => !(hide && (r.adult || (r.series_id !== null && adultIds.has(r.series_id)))))
        .map(({ adult: _a, ...r }) => ({ ...r, image: localPath(r.image) })),
      chapter_list: chapter_list.map((c) => ({ ...brief(c, progress)!, pages: c.pages, published_at: c.published_at })),
    };
  });

  router.get('/api/series/:id/cover', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    await seriesOr404(ctx.user, id);
    await scraper.pipe(`/api/content/series/${id}/cover`, ctx.req, ctx.res);
    return HANDLED;
  });

  router.get('/api/series/:id/art/:name', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!/^(banner|poster|(character|staff|relation)-\d{1,3})$/.test(ctx.params.name)) throw new HttpError(404, 'No such picture');
    await seriesOr404(ctx.user, id);
    const v = ctx.url.searchParams.get('v');
    await scraper.pipe(`/api/content/series/${id}/art/${ctx.params.name}${v ? `?v=${encodeURIComponent(v)}` : ''}`, ctx.req, ctx.res);
    return HANDLED;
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
    return { url: lists.start(ctx.user.id, k, redirectUrl(ctx.req, k), body.web === true) };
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
      if (q.get('error')) throw new HttpError(400, q.get('error') === 'access_denied' ? `You didn't allow ManhuaReader on ${name}.` : `${name} said: ${q.get('error_description') ?? q.get('error')}`);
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
      ctx.res.writeHead(302, { Location: `/settings?list=${k}&linked=${ok ? 1 : 0}`, 'Cache-Control': 'no-store' });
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
    const visible = new Map((await visibleSeries(ctx.user)).map((s) => [s.id, s]));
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
    await seriesOr404(ctx.user, id);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id) };
  });

  /** The reader picks the entry on a list for a series: `{"remote_id": 105398}`, or `null` for "not on this site". */
  router.put('/api/series/:id/lists/:service', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const k = serviceOf(ctx);
    await seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    const rid = body.remote_id === null ? null : int(body.remote_id as number, 'remote_id', { min: 1 });
    await lists.match(ctx.user.id, k, id, rid);
    return { rating: lists.rating(ctx.user.id, id), lists: await lists.tracking(ctx.user.id, id) };
  });

  /** The reader's own rating, 1 to 100 (null: none). Goes to the linked lists too. */
  router.put('/api/series/:id/rating', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    await seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    const score = body.score === null ? null : int(body.score as number, 'score', { min: 1, max: 100 });
    return { series_id: id, rating: lists.setRating(ctx.user.id, id, score) };
  });

  // ------------------------------------------------------------------ chapters, pages, progress

  async function chapterOr404(user: User, id: number) {
    const c = await scraper.chapter(id);
    if (c.adult && hides(user)) throw new HttpError(404, 'Chapter not found');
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
      pages: c.page_list.map((p) => ({ ...p, url: localPath(p.url) })),
      prev: brief(c.prev, progress),
      next: brief(c.next, progress),
      progress: progressJson(progress.get(c.id)),
    };
  });

  router.get('/api/chapters/:id/pages/:index', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const index = int(ctx.params.index, 'index', { min: 0 });
    const c = await chapterOr404(ctx.user, id);
    if (index >= c.page_list.length) throw new HttpError(404, 'No such page');
    await scraper.pipe(`/api/content/chapters/${id}/pages/${index}?v=${encodeURIComponent(c.version)}`, ctx.req, ctx.res);
    return HANDLED;
  });

  router.get('/api/chapters/:id/file', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    await chapterOr404(ctx.user, id);
    await scraper.pipe(`/api/content/chapters/${id}/file`, ctx.req, ctx.res);
    return HANDLED;
  });

  router.put('/api/progress/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const series = await scraper.seriesOfChapter(id);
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
    const series = await visibleSeries(ctx.user);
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
    if (listTimer) clearInterval(listTimer);
    lists.stop();
  }

  return { handle, accounts, settings, scraper, db, lists, close };
}
