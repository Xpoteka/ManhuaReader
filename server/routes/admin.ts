/** Admin: the accounts, and the server's settings (ManhuaScraper, Chaptarr, 18+, metadata, the list sites, security). */
import type { IncomingMessage } from 'node:http';

import { type Accounts, downloadsDirectly, publicUser, type Session, type User } from '../auth.ts';
import { type Chaptarr, isBookLanguage } from '../chaptarr.ts';
import type { Db, Settings } from '../db.ts';
import { bool, HttpError, int, readJson, type Router, str } from '../http.ts';
import { msg } from '../i18n.ts';
import type { Library } from '../library.ts';
import type { ListSync } from '../listsync.ts';
import type { Metadata } from '../metadata.ts';
import { normalizeUrl, type Scraper } from '../scraper.ts';
import { SERVICES } from '../trackers.ts';
import { hookSecret, serverAddresses } from './shared.ts';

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

type Config = () => { url: string; apiKey: string };

export type AdminDeps = {
  db: Db;
  settings: Settings;
  accounts: Accounts;
  scraper: Scraper;
  scraperConfig: Config;
  chaptarr: Chaptarr;
  chaptarrConfig: Config;
  library: Library;
  metadata: Metadata;
  lists: ListSync;
  showAdultDefault: () => boolean;
  canDownloadDefault: () => boolean;
  wholeAuthor: () => boolean;
  authorBooksWaiting: () => number;
  metadataOn: () => boolean;
  adminRemote: () => 'never' | 'two_factor';
  adminHere: (session: Session, home: boolean) => boolean;
  /** The folders an admin may add as libraries (empty: any). */
  libraryRoots: string[];
};

export function adminRoutes(router: Router, deps: AdminDeps): void {
  const { db, settings, accounts, scraper, scraperConfig, chaptarr, chaptarrConfig, library, metadata, lists } = deps;
  const { showAdultDefault, canDownloadDefault, wholeAuthor, authorBooksWaiting, metadataOn, adminRemote, adminHere, libraryRoots } = deps;
  const { publicBase, redirectUrl } = serverAddresses(settings);

  // ------------------------------------------------------------------ admin: accounts and server settings

  const userJson = (u: User, me: User) => ({
    ...publicUser(u),
    can_download: downloadsDirectly(u, canDownloadDefault()),
    can_download_choice: u.can_download,
    you: u.id === me.id,
    ...readingStats(u.id),
    devices: accounts.sessionCount(u.id),
  });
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
    const u = await accounts.create({ username: body.username, password: body.password, role, allow_adult: bool(body.allow_adult, 'allow_adult') ?? false, can_download: bool(body.can_download, 'can_download') });
    accounts.log('user_created', { user: ctx.user, ip: ctx.ip, detail: `${u.username} (${u.role}${u.allow_adult ? ', 18+' : ''})` });
    ctx.res.statusCode = 201;
    return userJson(u, ctx.user);
  });

  router.put('/api/users/:id', 'admin', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const body = await readJson(ctx.req);
    const before = accounts.get(id);
    const u = await accounts.update(id, { username: body.username, password: body.password, role: body.role, allow_adult: body.allow_adult, can_download: body.can_download });
    if (body.password) accounts.endSessions(id, id === ctx.user.id ? ctx.token : null);
    if (body.reset_two_factor === true && u.two_factor) accounts.disableTwoFactor(id);
    const changes = [
      before && before.username !== u.username ? `name ${before.username} → ${u.username}` : null,
      before && before.role !== u.role ? `role ${u.role}` : null,
      before && before.allow_adult !== u.allow_adult ? `18+ ${u.allow_adult ? 'allowed' : 'not allowed'}` : null,
      before && before.can_download !== u.can_download
        ? `downloads without asking: ${u.can_download === null ? 'server default' : u.can_download ? 'yes' : 'no'}`
        : null,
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
      can_download_default: canDownloadDefault(),
      whole_author: wholeAuthor(),
      book_language: settings.get('book_language') ?? '',
      whole_author_waiting: authorBooksWaiting(),
      metadata: metadataOn(),
      libraries: library.libraries(),
      chaptarr_url: chaptarrConfig().url,
      chaptarr_api_key_set: !!chaptarrConfig().apiKey,
      chaptarr_api_key_hint: chaptarrConfig().apiKey ? `…${chaptarrConfig().apiKey.slice(-4)}` : null,
      library_hook: { url: `${publicBase(req) || 'http://<this server>'}/api/library/changed`, secret: hookSecret(settings) },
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
    const download = bool(body.can_download_default, 'can_download_default');
    if (download !== undefined) settings.set('can_download_default', download ? '1' : '0');
    const whole = bool(body.whole_author, 'whole_author');
    if (whole !== undefined) settings.set('whole_author', whole ? '1' : '0');
    const language = str(body.book_language, 'book_language', { optional: true });
    if (language !== undefined) {
      if (language && !isBookLanguage(language)) throw new HttpError(400, 'book_language: en, de, es, fr, it, pt, ru, or empty');
      settings.set('book_language', language || null);
    }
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
    if (curl !== undefined || ckey !== undefined) chaptarr.forget();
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
    chaptarr.forget();
    const info = await chaptarr.test();
    void chaptarr.sync();
    return { ok: true, app: info.app, version: info.version };
  });
}
