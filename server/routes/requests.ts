/**
 * Asking for series (through ManhuaScraper) and books (through Chaptarr): Discover's search, the asks and
 * an admin's yes or no, and ManhuaScraper's release calendar. Both are optional: without them these
 * answer that they need connecting, or with nothing.
 */
import { createHmac, randomBytes } from 'node:crypto';

import { type Accounts, maySeeAdult, type User } from '../auth.ts';
import type { Books } from '../books.ts';
import type { Chaptarr } from '../chaptarr.ts';
import { type Db, nowIso, type Settings } from '../db.ts';
import { type FoundSeries, mergeFound } from '../discover.ts';
import { bool, HttpError, int, readJson, type Router, str } from '../http.ts';
import { msg } from '../i18n.ts';
import type { Library } from '../library.ts';
import type { Metadata } from '../metadata.ts';
import { shelfIds } from '../reading.ts';
import { INDEXER_KEY, type Scraper, type ScraperFound } from '../scraper.ts';
import { sameSecret, sendBytes } from './shared.ts';

export type RequestDeps = {
  db: Db;
  settings: Settings;
  accounts: Accounts;
  library: Library;
  books: Books;
  metadata: Metadata;
  scraper: Scraper;
  chaptarr: Chaptarr;
  hides: (u: User) => boolean;
};

export function requestRoutes(router: Router, deps: RequestDeps): void {
  const { db, settings, accounts, library, books, metadata, scraper, chaptarr, hides } = deps;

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
}
