/**
 * The reader's own lists on AniList and MyAnimeList (listsync.ts): linking accounts (and the sign-in pages
 * the sites send the browser back to), their settings, sync and entries, each series' entries, and ratings.
 */
import type { IncomingMessage } from 'node:http';

import type { Accounts, User } from '../auth.ts';
import type { Db, Settings } from '../db.ts';
import { bool, type Ctx, HANDLED, HttpError, int, readJson, readText, type Router, str } from '../http.ts';
import { msg, requestLanguage, sayIn, tr } from '../i18n.ts';
import type { Library } from '../library.ts';
import { CONTENTS, type Content, contentOf, leftOut, type ListSync, type TrackerRow } from '../listsync.ts';
import { SERVICES, STATUSES, type ServiceKey, type Status } from '../trackers.ts';
import { seriesAccess, serverAddresses } from './shared.ts';

export type ListDeps = {
  db: Db;
  settings: Settings;
  accounts: Accounts;
  library: Library;
  lists: ListSync;
  hides: (u: User) => boolean;
};

export function listRoutes(router: Router, deps: ListDeps): void {
  const { db, settings, accounts, library, lists, hides } = deps;
  const { visibleSeries, seriesOr404 } = seriesAccess(library, hides);
  const { publicBase, redirectUrl } = serverAddresses(settings);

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
}
