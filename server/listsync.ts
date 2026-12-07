/**
 * Each account's own AniList and MyAnimeList, kept in step with ManhuaReader (like Mihon's trackers):
 *
 * - **Saved series**: what is on the list (reading, planning, completed, paused by default) goes into
 *   the reader's library here, once: a series taken out of the library is not put back. Series added to
 *   the library here go onto the list as "planning" (or "reading" once started).
 * - **Progress**: the number of the last chapter read. It only moves forward: whichever side is further
 *   wins. Chapters read elsewhere are marked read here (only those in the library).
 * - **Ratings**: 1 to 100 here; the side that changed since the last sync wins.
 *
 * `tracker_entries` keeps what each list held at the last sync, so a change on either side can be told
 * apart from a change on the other. Series are matched with the ids the library knows (from metadata or
 * the folder's manhua.json, 1.0.0) or, failing that, by an exact title; the reader can pick by hand.
 */
import { type Db, nowIso, type Settings } from './db.ts';
import { HttpError } from './http.ts';
import { advanceStatus, derivedStatus, isShelfStatus, markRead, progressMap, shelfIds, type Progress, type ShelfStatus } from './reading.ts';
import type { Library, Series, SeriesIds } from './library.ts';
import {
  type Account,
  type Change,
  type ClientConfig,
  newState,
  newVerifier,
  type Remote,
  type Service,
  type ServiceKey,
  SERVICES,
  type Status,
  type Tokens,
  STATUSES,
  Unauthorized,
} from './trackers.ts';

export type TrackerRow = {
  user_id: number;
  service: ServiceKey;
  remote_user_id: string | null;
  remote_name: string | null;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  import_statuses: string;
  sync_progress: number;
  sync_ratings: number;
  add_to_list: number;
  /** 0: 18+ series are left out (not brought over, no progress or ratings either way). */
  sync_adult: number;
  linked_at: string;
  last_sync_at: string | null;
  last_error: string | null;
  last_summary: string | null;
};

export type EntryRow = {
  user_id: number;
  service: ServiceKey;
  remote_id: number;
  series_id: number | null;
  /** "id" (the library knows the id), "title", "manual" (picked by the reader; series_id null: "not this one"). */
  matched_by: string | null;
  title: string;
  alt_titles: string;
  cover: string | null;
  total_chapters: number | null;
  /** Null: not (or no longer) on the list. */
  status: Status | null;
  progress: number;
  score: number | null;
  local_score: number | null;
  imported: number;
  synced_at: string | null;
  /** 18+ on the site or in the library. */
  adult: number;
};

export type Summary = {
  at: string;
  entries: number;
  matched: number;
  unmatched: number;
  /** Put into the library here. */
  added: number;
  /** Put onto the list there. */
  listed: number;
  /** Chapters marked read here because the list was further. */
  read_here: number;
  /** Series whose progress went to the list. */
  read_there: number;
  rated_here: number;
  rated_there: number;
  /** 18+ entries left alone because the reader switched 18+ off for this list. */
  skipped_adult: number;
};

type Pending = { userId: number; key: ServiceKey; verifier: string; redirect: string; web: boolean; at: number };

/**
 * Why a series' lists need a look: a chapter was read, the reader rated it, put it in My library, took it
 * out of My library, picked its entry by hand, or its status in My library changed (by hand or by reading).
 */
export type PushReason = 'read' | 'rated' | 'added' | 'removed' | 'matched' | 'status';

const STATE_TTL = 15 * 60_000;
/** A series not found on a site by its title is looked up again after a day. */
const SEARCH_AGAIN_MS = 24 * 60 * 60_000;

/** Lower case, letters and digits only: "Solo Leveling!" and "solo-leveling" are the same title. */
export function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The number of the last chapter read, as the lists count it (12.5 counts as 12). */
export function localProgress(series: Series | undefined, progress: Map<number, Progress>): number {
  let best = 0;
  for (const c of series?.chapter_list ?? []) if (progress.get(c.id)?.completed) best = Math.max(best, Math.floor(c.number));
  return best;
}

type Index = { anilist: Map<number, number>; mal: Map<number, number>; titles: Map<string, Set<number>> };

function buildIndex(list: SeriesIds[]): Index {
  const idx: Index = { anilist: new Map(), mal: new Map(), titles: new Map() };
  for (const s of list) {
    if (s.ids.anilist) idx.anilist.set(s.ids.anilist, s.id);
    if (s.ids.mal) idx.mal.set(s.ids.mal, s.id);
    for (const t of [s.title, ...(s.alt_titles ?? [])]) {
      const n = normalizeTitle(t ?? '');
      if (n.length < 2) continue;
      if (!idx.titles.has(n)) idx.titles.set(n, new Set());
      idx.titles.get(n)!.add(s.id);
    }
  }
  return idx;
}

function matchRemote(key: ServiceKey, r: Remote, idx: Index): { series_id: number; by: string } | null {
  const byId = key === 'anilist' ? (idx.anilist.get(r.remote_id) ?? (r.mal_id ? idx.mal.get(r.mal_id) : undefined)) : idx.mal.get(r.remote_id);
  if (byId !== undefined) return { series_id: byId, by: 'id' };
  const hits = new Set<number>();
  for (const t of [r.title, ...r.alt_titles]) for (const id of idx.titles.get(normalizeTitle(t)) ?? []) hits.add(id);
  return hits.size === 1 ? { series_id: [...hits][0], by: 'title' } : null;
}

export type ListSyncOptions = {
  db: Db;
  settings: Settings;
  library: Library;
  services: Record<ServiceKey, Service>;
  /** Wait before sending a change to the lists, so a burst of reading makes one call (ms). */
  pushDelayMs?: number;
};

export class ListSync {
  db: Db;
  settings: Settings;
  library: Library;
  services: Record<ServiceKey, Service>;
  pushDelayMs: number;
  private states = new Map<string, Pending>();
  private locks = new Map<string, Promise<unknown>>();
  private timers = new Map<string, { timer: ReturnType<typeof setTimeout>; why: Set<PushReason> }>();
  private running = new Set<Promise<unknown>>();
  private searched = new Map<string, number>();

  constructor(o: ListSyncOptions) {
    this.db = o.db;
    this.settings = o.settings;
    this.library = o.library;
    this.services = o.services;
    this.pushDelayMs = o.pushDelayMs ?? 5_000;
  }

  service(key: string): Service {
    if (!(SERVICES as string[]).includes(key)) throw new HttpError(404, `No list site called ${key}`);
    return this.services[key as ServiceKey];
  }

  /** The app an admin registered on the site, or null when there is none yet. */
  client(key: ServiceKey): ClientConfig | null {
    const clientId = (this.settings.get(`${key}_client_id`) ?? '').trim();
    const clientSecret = (this.settings.get(`${key}_client_secret`) ?? '').trim();
    if (!clientId) return null;
    // AniList without a secret only works through its pin page, where it shows the token to copy.
    if (key === 'anilist' && !clientSecret && this.registered(key) !== this.services.anilist.pinUrl) return null;
    return { clientId, clientSecret };
  }

  /** The redirect URL the admin says is registered on the site ('' when they left it to the server). */
  registered(key: ServiceKey): string {
    return (this.settings.get(`${key}_redirect_url`) ?? '').trim();
  }

  /** The redirect URL to send: the registered one, else this server's own callback. */
  redirect(key: ServiceKey, callback: string): string {
    return this.registered(key) || callback;
  }

  /** True when the site can't bring the reader back to this server by itself: they copy the address or code over. */
  pasteMode(key: ServiceKey): boolean {
    const c = this.client(key);
    if (key === 'anilist' && c && !c.clientSecret) return true;
    const reg = this.registered(key);
    return !!reg && !reg.endsWith(`/api/lists/${key}/callback`);
  }

  link(userId: number, key: ServiceKey): TrackerRow | null {
    return (this.db.prepare('SELECT * FROM trackers WHERE user_id = ? AND service = ?').get(userId, key) as TrackerRow | undefined) ?? null;
  }

  links(userId: number): TrackerRow[] {
    return this.db.prepare('SELECT * FROM trackers WHERE user_id = ?').all(userId) as TrackerRow[];
  }

  /** What the list held at the last sync (without the "not on this site" markers). */
  entries(userId: number, key: ServiceKey): EntryRow[] {
    return this.db
      .prepare('SELECT * FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id > 0 ORDER BY title COLLATE NOCASE')
      .all(userId, key) as EntryRow[];
  }

  /** Series the reader said have no entry on this site (marker rows with the negative series id). */
  notOnSite(userId: number, key: ServiceKey): Set<number> {
    const rows = this.db.prepare('SELECT remote_id FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id < 0').all(userId, key) as {
      remote_id: number;
    }[];
    return new Set(rows.map((r) => -r.remote_id));
  }

  rating(userId: number, seriesId: number): number | null {
    const r = this.db.prepare('SELECT score FROM ratings WHERE user_id = ? AND series_id = ?').get(userId, seriesId) as { score: number } | undefined;
    return r?.score ?? null;
  }

  private writeRating(userId: number, seriesId: number, score: number | null): void {
    if (score === null) this.db.prepare('DELETE FROM ratings WHERE user_id = ? AND series_id = ?').run(userId, seriesId);
    else
      this.db
        .prepare(
          'INSERT INTO ratings (user_id, series_id, score, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, series_id) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at',
        )
        .run(userId, seriesId, Math.min(100, Math.max(1, Math.round(score))), nowIso());
  }

  /** The reader's own rating (1 to 100, null clears it); it goes to the linked lists shortly. */
  setRating(userId: number, seriesId: number, score: number | null): number | null {
    this.writeRating(userId, seriesId, score);
    this.schedule(userId, seriesId, 'rated');
    return this.rating(userId, seriesId);
  }

  // ---------------------------------------------------------------- linking

  /**
   * Where to send the reader to allow ManhuaReader in. `paste`: the site won't come back here by itself
   * (a pin page, or a registered address this server doesn't answer at), so the reader pastes what they get.
   */
  start(userId: number, key: ServiceKey, callback: string, web: boolean): { url: string; paste: boolean; redirect: string } {
    const c = this.client(key);
    if (!c) throw new HttpError(409, `${this.services[key].name} isn't set up on this server yet. An admin adds it in Settings, Admin, List sites.`);
    const now = Date.now();
    for (const [k, v] of this.states) if (now - v.at > STATE_TTL) this.states.delete(k);
    const state = newState();
    const verifier = newVerifier();
    const redirect = this.redirect(key, callback);
    this.states.set(state, { userId, key, verifier, redirect, web, at: now });
    return { url: this.services[key].authorizeUrl(c, redirect, state, verifier), paste: this.pasteMode(key), redirect };
  }

  /** The site sent the reader back with a code: trade it for a token and link the account. */
  async finish(key: ServiceKey, code: string, state: string): Promise<{ userId: number; account: Account; web: boolean }> {
    const p = this.states.get(state);
    if (!p || p.key !== key || Date.now() - p.at > STATE_TTL) throw new HttpError(400, 'This link has expired. Start again from ManhuaReader.');
    this.states.delete(state);
    const account = await this.store(p.userId, key, await this.trade(key, code, p));
    return { userId: p.userId, account, web: p.web };
  }

  /**
   * What the reader copied after allowing ManhuaReader: the whole address the site sent them to (with
   * ?code= and &state=, or #access_token=), the code alone, or the token AniList's pin page shows.
   */
  async finishPasted(userId: number, key: ServiceKey, input: string): Promise<Account> {
    const name = this.services[key].name;
    const text = input.trim().replace(/\s+/g, '');
    if (!text) throw new HttpError(400, `Paste the address ${name} sent you to, or the code it shows.`);
    let code: string | null = null;
    let state: string | null = null;
    let token: string | null = null;
    const at = text.search(/[?#]/);
    if (at >= 0 && /(code|access_token|error)=/.test(text)) {
      const q = new URLSearchParams(text.slice(at + 1).replace(/#/g, '&'));
      const error = q.get('error');
      if (error)
        throw new HttpError(
          400,
          error === 'access_denied' ? `You didn't allow ManhuaReader on ${name}.` : `${name} said: ${q.get('error_description') ?? error}`,
        );
      code = q.get('code');
      state = q.get('state');
      token = q.get('access_token');
    } else if (/^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(text))
      token = text; // AniList's tokens are JWTs
    else code = text;
    if (!code && !token)
      throw new HttpError(400, `There is no code in that address. Copy the address of the page ${name} sent you to after you allowed ManhuaReader.`);

    // The sign-in this belongs to: the one in the address, else this reader's latest for the site.
    const now = Date.now();
    let found: [string, Pending] | undefined;
    if (state) {
      const p = this.states.get(state);
      if (p && p.userId === userId && p.key === key) found = [state, p];
    } else {
      for (const e of this.states) if (e[1].userId === userId && e[1].key === key && (!found || e[1].at >= found[1].at)) found = e;
    }
    if (found && now - found[1].at > STATE_TTL) found = undefined;
    if (token) {
      if (found) this.states.delete(found[0]);
      let tokens;
      try {
        tokens = this.services[key].pasted(token);
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(400, `That isn't a ${name} token.`);
      }
      try {
        return await this.store(userId, key, tokens);
      } catch (e) {
        if (e instanceof Unauthorized) throw new HttpError(400, `${name} didn't accept that token. Press Link again and copy the new one.`);
        throw e;
      }
    }
    if (!found)
      throw new HttpError(400, `This sign-in has expired or was started elsewhere. Press Link again, allow ManhuaReader, then paste the new address.`);
    this.states.delete(found[0]);
    return this.store(userId, key, await this.trade(key, code!, found[1]));
  }

  private async trade(key: ServiceKey, code: string, p: Pending) {
    const c = this.client(key);
    if (!c) throw new HttpError(409, `${this.services[key].name} isn't set up on this server any more.`);
    const svc = this.services[key];
    try {
      return await svc.exchange(c, code, p.redirect, p.verifier);
    } catch (e) {
      if (e instanceof Unauthorized) throw new HttpError(400, `${svc.name} didn't accept the sign-in. Try again.`);
      throw e;
    }
  }

  /** Keeps the new token and who it belongs to, then brings the list over in the background. */
  private async store(userId: number, key: ServiceKey, tokens: Tokens): Promise<Account> {
    const account = await this.services[key].me(tokens.access_token);
    const now = nowIso();
    const old = this.link(userId, key);
    if (old && old.remote_user_id !== account.id) this.db.prepare('DELETE FROM tracker_entries WHERE user_id = ? AND service = ?').run(userId, key);
    this.db
      .prepare(
        `INSERT INTO trackers (user_id, service, remote_user_id, remote_name, access_token, refresh_token, expires_at, linked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, service) DO UPDATE SET remote_user_id = excluded.remote_user_id, remote_name = excluded.remote_name,
           access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, last_error = NULL`,
      )
      .run(userId, key, account.id, account.name, tokens.access_token, tokens.refresh_token, tokens.expires_at, now);
    this.background(this.sync(userId, key));
    return account;
  }

  unlink(userId: number, key: ServiceKey): void {
    this.db.prepare('DELETE FROM tracker_entries WHERE user_id = ? AND service = ?').run(userId, key);
    this.db.prepare('DELETE FROM trackers WHERE user_id = ? AND service = ?').run(userId, key);
  }

  updateLink(
    userId: number,
    key: ServiceKey,
    o: { import_statuses?: Status[]; sync_progress?: boolean; sync_ratings?: boolean; add_to_list?: boolean; sync_adult?: boolean },
  ): TrackerRow {
    if (!this.link(userId, key)) throw new HttpError(404, `${this.services[key].name} isn't linked`);
    if (o.import_statuses) {
      const bad = o.import_statuses.filter((s) => !(STATUSES as readonly string[]).includes(s));
      if (bad.length) throw new HttpError(400, `Unknown status: ${bad.join(', ')}`);
      this.db.prepare('UPDATE trackers SET import_statuses = ? WHERE user_id = ? AND service = ?').run(o.import_statuses.join(','), userId, key);
    }
    for (const k of ['sync_progress', 'sync_ratings', 'add_to_list', 'sync_adult'] as const) {
      if (o[k] !== undefined) this.db.prepare(`UPDATE trackers SET ${k} = ? WHERE user_id = ? AND service = ?`).run(o[k] ? 1 : 0, userId, key);
    }
    return this.link(userId, key)!;
  }

  /** Runs `fn` with a working token: refreshes it when it is about to end or the site refuses it. */
  private async withToken<T>(row: TrackerRow, fn: (token: string) => Promise<T>): Promise<T> {
    const svc = this.services[row.service];
    const soon = row.expires_at && Date.parse(row.expires_at) - Date.now() < 86_400_000;
    let token = row.access_token;
    let refreshed = false;
    const refresh = async () => {
      const c = this.client(row.service);
      const t = c && row.refresh_token ? await svc.refresh(c, row.refresh_token).catch((e) => (e instanceof Unauthorized ? null : Promise.reject(e))) : null;
      if (!t) return false;
      this.db
        .prepare('UPDATE trackers SET access_token = ?, refresh_token = COALESCE(?, refresh_token), expires_at = ? WHERE user_id = ? AND service = ?')
        .run(t.access_token, t.refresh_token, t.expires_at, row.user_id, row.service);
      row.access_token = token = t.access_token;
      if (t.refresh_token) row.refresh_token = t.refresh_token;
      row.expires_at = t.expires_at;
      refreshed = true;
      return true;
    };
    if (soon && row.refresh_token) await refresh();
    try {
      return await fn(token);
    } catch (e) {
      if (!(e instanceof Unauthorized)) throw e;
      if (!refreshed && (await refresh())) return fn(token);
      const msg = `Your ${svc.name} sign-in has ended. Link it again.`;
      this.db.prepare('UPDATE trackers SET last_error = ? WHERE user_id = ? AND service = ?').run(msg, row.user_id, row.service);
      throw new HttpError(409, msg);
    }
  }

  // ---------------------------------------------------------------- syncing

  /** One thing at a time per account and site. */
  private serial<T>(k: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(k) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(k, tail);
    void tail.then(() => {
      if (this.locks.get(k) === tail) this.locks.delete(k);
    });
    return next;
  }

  private background(p: Promise<unknown>): void {
    const q = p.catch((e) => {
      if (!(e instanceof HttpError)) console.error('List sync:', e);
    });
    this.running.add(q);
    void q.finally(() => this.running.delete(q));
  }

  /** Waits for every change on its way to the lists (tests). */
  async idle(): Promise<void> {
    for (const [k, t] of this.timers) {
      clearTimeout(t.timer);
      this.timers.delete(k);
      const [u, s] = k.split(':');
      this.background(this.pushSeries(Number(u), Number(s), t.why));
    }
    while (this.running.size) await Promise.all([...this.running]);
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t.timer);
    this.timers.clear();
  }

  /** Every linked account, one after the other (the hourly run). */
  async syncAll(): Promise<void> {
    const rows = this.db.prepare('SELECT user_id, service FROM trackers').all() as { user_id: number; service: ServiceKey }[];
    for (const r of rows) await this.sync(r.user_id, r.service).catch(() => undefined);
  }

  sync(userId: number, key: ServiceKey): Promise<Summary> {
    return this.serial(`${userId}:${key}`, async () => {
      try {
        const s = await this.syncNow(userId, key);
        this.db
          .prepare('UPDATE trackers SET last_sync_at = ?, last_error = NULL, last_summary = ? WHERE user_id = ? AND service = ?')
          .run(s.at, JSON.stringify(s), userId, key);
        return s;
      } catch (e) {
        const msg = e instanceof HttpError ? e.message : 'Something went wrong';
        if (!(e instanceof HttpError)) console.error('List sync:', e);
        this.db.prepare('UPDATE trackers SET last_error = ? WHERE user_id = ? AND service = ?').run(msg, userId, key);
        throw e;
      }
    });
  }

  private async syncNow(userId: number, key: ServiceKey): Promise<Summary> {
    const row = this.link(userId, key);
    if (!row) throw new HttpError(404, `${this.services[key].name} isn't linked`);
    const svc = this.services[key];
    const account = { id: row.remote_user_id ?? '', name: row.remote_name ?? '' };
    const remote = await this.withToken(row, (t) => svc.list(t, account));
    const [idList, all] = [this.library.seriesIds(), this.library.allSeries()];
    const idx = buildIndex(idList);
    const byId = new Map(all.map((s) => [s.id, s]));
    const statuses = new Set(row.import_statuses.split(',').filter(Boolean));
    const shelf = shelfIds(this.db, userId);
    let progress = progressMap(this.db, userId);
    const old = new Map(this.entries(userId, key).map((e) => [e.remote_id, e]));
    const sum: Summary = {
      at: nowIso(),
      entries: remote.length,
      matched: 0,
      unmatched: 0,
      added: 0,
      listed: 0,
      read_here: 0,
      read_there: 0,
      rated_here: 0,
      rated_there: 0,
      skipped_adult: 0,
    };
    const notHere = this.notOnSite(userId, key);
    const seen = new Set<number>();
    const listed = new Set<number>();

    for (const r of remote) {
      seen.add(r.remote_id);
      const before = old.get(r.remote_id);
      let sid: number | null = null;
      let by: string | null = null;
      // picked by hand, or found by its title when the library had no id: kept
      if (before?.matched_by === 'manual' || (before?.matched_by === 'search' && before.series_id !== null)) [sid, by] = [before.series_id, before.matched_by];
      else {
        const m = matchRemote(key, r, idx);
        if (m) [sid, by] = [m.series_id, m.by];
      }
      if (sid !== null && by !== 'manual' && notHere.has(sid)) [sid, by] = [null, null]; // the reader said: not this one
      if (sid !== null && !byId.has(sid)) [sid, by] = [null, null]; // gone from the library
      const adult = r.adult || (sid !== null && !!byId.get(sid)?.adult);
      if (adult && !row.sync_adult) {
        // 18+ left out: remember the entry, touch nothing. Switched back on, it counts as first seen.
        sum.skipped_adult++;
        if (sid !== null) listed.add(sid);
        this.saveEntry(userId, key, r, sid, by, before?.imported ?? 0, before?.local_score ?? null, true, false);
        continue;
      }
      let imported = before?.imported ?? 0;
      let local: number | null = null;
      if (sid === null) sum.unmatched++;
      else {
        sum.matched++;
        listed.add(sid);
        // Saved series: into the library once.
        if (!imported && r.status && statuses.has(r.status)) {
          if (!shelf.has(sid)) {
            this.db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)').run(userId, sid, nowIso(), r.status);
            shelf.add(sid);
            sum.added++;
          }
          imported = 1;
        } else if (!imported && shelf.has(sid)) imported = 1;

        const change: Change = {};
        const series = byId.get(sid);
        let mine = localProgress(series, progress);
        if (row.sync_progress) {
          if (r.progress > mine && (!before?.synced_at || r.progress !== before.progress)) {
            const picked = (series?.chapter_list ?? [])
              .filter((c) => Math.floor(c.number) <= r.progress && !progress.get(c.id)?.completed)
              .map((c) => ({ id: c.id, series_id: sid!, pages: c.pages }));
            if (picked.length) {
              markRead(this.db, userId, picked, true);
              sum.read_here += picked.length;
              progress = progressMap(this.db, userId);
              mine = localProgress(series, progress);
              if (series) advanceStatus(this.db, userId, series);
            }
          } else if (mine > r.progress) {
            Object.assign(change, progressChange(r, mine));
          }
        }
        // A status changed on the site since the last sync: My library takes it.
        if (shelf.has(sid) && before?.synced_at && r.status && before.status && r.status !== before.status) {
          this.db.prepare('UPDATE shelf SET status = ? WHERE user_id = ? AND series_id = ?').run(r.status, userId, sid);
          this.schedule(userId, sid, 'status'); // on to the other list
        }
        local = this.rating(userId, sid);
        if (row.sync_ratings) {
          const first = !before?.synced_at;
          const remoteMoved = first ? local === null && r.score !== null : r.score !== before!.score;
          const localMoved = first ? local !== null && svc.stored(local) !== r.score : local !== before!.local_score;
          if (remoteMoved) {
            this.writeRating(userId, sid, r.score);
            local = this.rating(userId, sid);
            sum.rated_here++;
          } else if (localMoved && svc.stored(local) !== r.score) change.score = local;
        }
        if (Object.keys(change).length) {
          const after = await this.withToken(row, (t) => svc.save(t, r.remote_id, change));
          if (change.progress !== undefined) sum.read_there++;
          if (change.score !== undefined) sum.rated_there++;
          Object.assign(r, after);
        }
      }
      this.saveEntry(userId, key, r, sid, by, imported, local, adult);
    }

    // Gone from the list there: keep what we knew (so it isn't put back), without a status.
    for (const e of old.values()) {
      if (!seen.has(e.remote_id) && e.status !== null) {
        this.db
          .prepare('UPDATE tracker_entries SET status = NULL, synced_at = ? WHERE user_id = ? AND service = ? AND remote_id = ?')
          .run(sum.at, userId, key, e.remote_id);
      }
    }

    // Series in the library here that the list has never had: onto the list.
    if (row.add_to_list) {
      const known = new Set(
        (
          this.db.prepare('SELECT series_id FROM tracker_entries WHERE user_id = ? AND service = ? AND series_id IS NOT NULL').all(userId, key) as {
            series_id: number;
          }[]
        ).map((x) => x.series_id),
      );
      for (const sid of shelf) {
        if (listed.has(sid) || known.has(sid) || notHere.has(sid)) continue;
        if (!row.sync_adult && byId.get(sid)?.adult) continue;
        const rid = remoteIdFor(key, sid, idList);
        if (!rid || old.has(rid)) continue;
        if (await this.addToList(row, svc, sid, rid, byId.get(sid), progress)) sum.listed++;
      }
    }
    return sum;
  }

  private saveEntry(
    userId: number,
    key: ServiceKey,
    r: Remote,
    sid: number | null,
    by: string | null,
    imported: number,
    local: number | null,
    adult = r.adult,
    synced = true,
  ): void {
    this.db
      .prepare(
        `INSERT INTO tracker_entries (user_id, service, remote_id, series_id, matched_by, title, alt_titles, cover, total_chapters, status, progress, score, local_score, imported, synced_at, adult)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, service, remote_id) DO UPDATE SET series_id = excluded.series_id, matched_by = excluded.matched_by, title = excluded.title,
           alt_titles = excluded.alt_titles, cover = excluded.cover, total_chapters = excluded.total_chapters, status = excluded.status,
           progress = excluded.progress, score = excluded.score, local_score = excluded.local_score, imported = excluded.imported, synced_at = excluded.synced_at, adult = excluded.adult`,
      )
      .run(
        userId,
        key,
        r.remote_id,
        sid,
        by,
        r.title,
        JSON.stringify(r.alt_titles),
        r.cover,
        r.total_chapters,
        r.status,
        r.progress,
        r.score,
        local,
        imported,
        synced ? nowIso() : null,
        adult ? 1 : 0,
      );
  }

  /** Puts a series onto the list: "reading" once started, else "planning", with the reader's rating. */
  private async addToList(
    row: TrackerRow,
    svc: Service,
    sid: number,
    rid: number,
    series: Series | undefined,
    progress: Map<number, Progress>,
  ): Promise<boolean> {
    const current = await this.withToken(row, (t) => svc.get(t, rid));
    if (!current) return false;
    const mine = localProgress(series, progress);
    const local = this.rating(row.user_id, sid);
    if (current.status === null) {
      const change: Change = { status: this.myStatus(row.user_id, series, progress) ?? (mine > 0 ? 'reading' : 'planning') };
      if (mine > 0 && row.sync_progress) Object.assign(change, progressChange(current, mine));
      if (local !== null && row.sync_ratings) change.score = local;
      Object.assign(current, await this.withToken(row, (t) => svc.save(t, rid, change)));
    }
    const was = this.db
      .prepare('SELECT matched_by FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id = ?')
      .get(row.user_id, row.service, rid) as { matched_by: string | null } | undefined;
    this.saveEntry(
      row.user_id,
      row.service,
      current,
      sid,
      was?.matched_by === 'manual' || was?.matched_by === 'search' ? was.matched_by : 'id',
      1,
      local,
      current.adult || !!series?.adult,
    );
    return true;
  }

  /**
   * After reading, rating, or adding to or taking out of My library: send what changed for one series,
   * shortly (a burst of reading makes one call). Adding and taking out cancel each other: the last wins.
   */
  schedule(userId: number, seriesId: number, why: PushReason = 'read'): void {
    if (!this.links(userId).length) return;
    const k = `${userId}:${seriesId}`;
    const old = this.timers.get(k);
    if (old) clearTimeout(old.timer);
    const reasons = old?.why ?? new Set<PushReason>();
    if (why === 'added') reasons.delete('removed');
    if (why === 'removed') reasons.delete('added');
    reasons.add(why);
    const timer = setTimeout(() => {
      this.timers.delete(k);
      this.background(this.pushSeries(userId, seriesId, reasons));
    }, this.pushDelayMs);
    timer.unref?.();
    this.timers.set(k, { timer, why: reasons });
  }

  /**
   * Sends one series to each linked list: progress and rating (adding it there when it isn't yet), or,
   * taken out of My library, takes it off the list (see `takeOff`).
   */
  async pushSeries(userId: number, seriesId: number, reasons: Iterable<PushReason> = ['read']): Promise<void> {
    const why = new Set(reasons);
    // asked for by the reader: put it on the list even before a chapter is read
    const explicit = why.has('added') || why.has('rated') || why.has('matched');
    for (const row of this.links(userId)) {
      await this.serial(`${userId}:${row.service}`, async () => {
        const fresh = this.link(userId, row.service);
        if (!fresh) return;
        const svc = this.services[row.service];
        const series = this.library.allSeries().find((s) => s.id === seriesId);
        const progress = progressMap(this.db, userId, [seriesId]);
        const onShelf = shelfIds(this.db, userId).has(seriesId);
        if (this.notOnSite(userId, row.service).has(seriesId)) return;
        let entry = this.entryFor(userId, row.service, seriesId);
        if (!fresh.sync_adult && (series?.adult || entry?.adult)) return; // 18+ left out of this list
        const mine = localProgress(series, progress);
        if (why.has('removed') && !onShelf) {
          if (fresh.add_to_list && entry?.status) await this.takeOff(fresh, svc, entry, mine);
          return;
        }
        if (!entry || entry.status === null) {
          // Onto the list: when the reader asked (library, rating) or started reading it.
          if (!fresh.add_to_list || !(onShelf || mine > 0 || explicit)) return;
          if (entry && !explicit && mine === 0) return; // taken off the list there: leave it off
          const idList = this.library.seriesIds();
          let rid = entry?.remote_id ?? remoteIdFor(row.service, seriesId, idList);
          const names = idList.find((s) => s.id === seriesId);
          if (!rid && names) {
            // The library has no id for this site: look it up by its title, once a day at most.
            const found = await this.findByTitle(fresh, svc, names);
            if (found) {
              rid = found.remote_id;
              entry = this.entryFor(userId, row.service, seriesId);
              if (found.status !== null) {
                // already on the list there, under a title the last sync didn't recognise: send progress below
                if (!entry || entry.status === null) return;
              }
            }
          }
          if (!entry || entry.status === null) {
            if (rid) await this.addToList(fresh, svc, seriesId, rid, series, progress);
            else console.log(`List sync: ${series?.title ?? `series ${seriesId}`} isn't on ${svc.name}, nothing to send`);
            return;
          }
        }
        const change: Change = {};
        if (fresh.sync_progress && mine > entry.progress) Object.assign(change, progressChange(entry, mine));
        // The status in My library (set by hand, or moved on by reading) goes to the list, unless the list
        // just completed it at its last chapter.
        const status = onShelf && (why.has('status') || why.has('added')) ? this.myStatus(userId, series, progress) : null;
        if (status && change.status !== 'completed') {
          if (status !== entry.status) change.status = status;
          else delete change.status;
        }
        const local = this.rating(userId, seriesId);
        if (fresh.sync_ratings && local !== entry.local_score && svc.stored(local) !== entry.score) change.score = local;
        if (!Object.keys(change).length) {
          if (local !== entry.local_score)
            this.db
              .prepare('UPDATE tracker_entries SET local_score = ? WHERE user_id = ? AND service = ? AND remote_id = ?')
              .run(local, userId, row.service, entry.remote_id);
          return;
        }
        const target = entry;
        const after = await this.withToken(fresh, (t) => svc.save(t, target.remote_id, change));
        this.db
          .prepare(
            'UPDATE tracker_entries SET status = ?, progress = ?, score = ?, local_score = ?, synced_at = ? WHERE user_id = ? AND service = ? AND remote_id = ?',
          )
          .run(after.status, after.progress, after.score, local, nowIso(), userId, row.service, entry.remote_id);
        console.log(`List sync: ${entry.title} on ${svc.name}: ${describe(change)}`);
      });
    }
  }

  /** The reader's status for a series in My library (worked out from reading when never set); null: not in it. */
  private myStatus(userId: number, series: Series | undefined, progress: Map<number, Progress>): ShelfStatus | null {
    if (!series) return null;
    const row = this.db.prepare('SELECT status FROM shelf WHERE user_id = ? AND series_id = ?').get(userId, series.id) as { status: string | null } | undefined;
    if (!row) return null;
    return isShelfStatus(row.status) ? row.status : derivedStatus(series, progress);
  }

  /** The entry a series has on a list (the one still on it first). */
  private entryFor(userId: number, key: ServiceKey, seriesId: number): EntryRow | undefined {
    return this.db
      .prepare('SELECT * FROM tracker_entries WHERE user_id = ? AND service = ? AND series_id = ? AND remote_id > 0 ORDER BY status IS NULL, remote_id LIMIT 1')
      .get(userId, key, seriesId) as EntryRow | undefined;
  }

  /**
   * Taken out of My library: off the list too. Never read: the entry is deleted there (it was only a plan).
   * Read some of it: marked Dropped, so what was read stays on the list. Completed (or already dropped):
   * left as it is. Either way it is not brought back into the library by the next sync.
   */
  private async takeOff(row: TrackerRow, svc: Service, entry: EntryRow, mine: number): Promise<void> {
    const at = nowIso();
    if (entry.status === 'completed' || entry.status === 'dropped') {
      this.db
        .prepare('UPDATE tracker_entries SET imported = 1 WHERE user_id = ? AND service = ? AND remote_id = ?')
        .run(row.user_id, row.service, entry.remote_id);
      return;
    }
    if (Math.max(mine, entry.progress) === 0) {
      await this.withToken(row, (t) => svc.remove(t, entry.remote_id));
      this.db
        .prepare(
          'UPDATE tracker_entries SET status = NULL, progress = 0, score = NULL, imported = 1, synced_at = ? WHERE user_id = ? AND service = ? AND remote_id = ?',
        )
        .run(at, row.user_id, row.service, entry.remote_id);
      console.log(`List sync: ${entry.title} taken off ${svc.name}`);
      return;
    }
    const change: Change = { status: 'dropped' };
    if (row.sync_progress && mine > entry.progress) change.progress = mine;
    const after = await this.withToken(row, (t) => svc.save(t, entry.remote_id, change));
    this.db
      .prepare(
        'UPDATE tracker_entries SET status = ?, progress = ?, score = ?, imported = 1, synced_at = ? WHERE user_id = ? AND service = ? AND remote_id = ?',
      )
      .run(after.status, after.progress, after.score, at, row.user_id, row.service, entry.remote_id);
    console.log(`List sync: ${entry.title} on ${svc.name}: ${describe(change)}`);
  }

  /**
   * A series the library has no id for on this site: searched for by its titles. Only an exact title
   * (one series, nothing else with that name) counts; it is kept like a pick by hand ("search"), so the
   * next sync doesn't undo it. Not found: tried again a day later.
   */
  private async findByTitle(row: TrackerRow, svc: Service, series: SeriesIds): Promise<Remote | null> {
    const k = `${row.user_id}:${row.service}:${series.id}`;
    const last = this.searched.get(k);
    if (last && Date.now() - last < SEARCH_AGAIN_MS) return null;
    this.searched.set(k, Date.now());
    const names = new Set([series.title, ...(series.alt_titles ?? [])].map((t) => normalizeTitle(t ?? '')).filter((t) => t.length >= 2));
    if (!names.size) return null;
    let hits: Remote[];
    try {
      hits = await this.withToken(row, (t) => svc.search(t, series.title));
    } catch (e) {
      console.log(`List sync: couldn't look ${series.title} up on ${svc.name}: ${e instanceof Error ? e.message : e}`);
      return null;
    }
    const same = hits.filter((h) => [h.title, ...h.alt_titles].some((t) => names.has(normalizeTitle(t))));
    if (same.length !== 1) return null;
    const r = same[0];
    // Another series here already has this entry: not sure enough.
    const taken = this.db
      .prepare('SELECT series_id FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id = ? AND series_id IS NOT NULL AND series_id != ?')
      .get(row.user_id, row.service, r.remote_id, series.id);
    if (taken) return null;
    const before = this.db
      .prepare('SELECT * FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id = ?')
      .get(row.user_id, row.service, r.remote_id) as EntryRow | undefined;
    this.saveEntry(
      row.user_id,
      row.service,
      r,
      series.id,
      'search',
      before?.imported ?? 1,
      before?.local_score ?? null,
      r.adult || !!series.adult,
      !!before?.synced_at,
    );
    console.log(`List sync: found ${series.title} on ${svc.name} as ${r.title} (${r.remote_id})`);
    return r;
  }
  // ---------------------------------------------------------------- one series

  /** What each linked list says about a series. */
  async tracking(userId: number, seriesId: number) {
    const ids = this.library.seriesIds().find((s) => s.id === seriesId);
    return SERVICES.map((key) => {
      const svc = this.services[key];
      const row = this.link(userId, key);
      const e = row
        ? (this.db
            .prepare('SELECT * FROM tracker_entries WHERE user_id = ? AND service = ? AND series_id = ? ORDER BY status IS NULL LIMIT 1')
            .get(userId, key, seriesId) as EntryRow | undefined)
        : undefined;
      const none = row ? this.notOnSite(userId, key).has(seriesId) : false;
      const known = ids && !none ? (key === 'anilist' ? ids.ids.anilist : ids.ids.mal) : null;
      const remoteId = e?.remote_id ?? known ?? null;
      return {
        service: key,
        name: svc.name,
        available: !!this.client(key),
        linked: !!row,
        remote_id: remoteId,
        url: remoteId ? svc.url(remoteId) : null,
        matched_by: none ? 'none' : (e?.matched_by ?? (known ? 'id' : null)),
        on_list: !!e?.status,
        title: e?.title ?? null,
        status: e?.status ?? null,
        progress: e?.progress ?? null,
        score: e?.score ?? null,
        total_chapters: e?.total_chapters ?? null,
        /** 18+ and the reader left 18+ out of this list: nothing syncs for it. */
        adult_off: !!row && !row.sync_adult && (!!ids?.adult || !!e?.adult),
      };
    });
  }

  async search(userId: number, key: ServiceKey, query: string): Promise<Remote[]> {
    const row = this.link(userId, key);
    if (!row) throw new HttpError(404, `${this.services[key].name} isn't linked`);
    const q = query.trim();
    if (!q) return [];
    return this.withToken(row, (t) => this.services[key].search(t, q));
  }

  /** The reader picked the entry for a series (or said there is none: remoteId null). */
  async match(userId: number, key: ServiceKey, seriesId: number, remoteId: number | null): Promise<void> {
    const row = this.link(userId, key);
    if (!row) throw new HttpError(404, `${this.services[key].name} isn't linked`);
    await this.serial(`${userId}:${key}`, async () => {
      // Whatever pointed at this series before doesn't any more.
      this.db
        .prepare("UPDATE tracker_entries SET series_id = NULL, matched_by = 'manual' WHERE user_id = ? AND service = ? AND series_id = ?")
        .run(userId, key, seriesId);
      this.db.prepare('DELETE FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id = ?').run(userId, key, -seriesId);
      if (remoteId === null) {
        // A marker row (negative id) so the ids the library knows aren't used for this series.
        this.db
          .prepare("INSERT INTO tracker_entries (user_id, service, remote_id, series_id, matched_by, title, synced_at) VALUES (?, ?, ?, NULL, 'manual', '', ?)")
          .run(userId, key, -seriesId, nowIso());
        return;
      }
      const r = await this.withToken(row, (t) => this.services[key].get(t, remoteId));
      if (!r) throw new HttpError(404, `No such series on ${this.services[key].name}`);
      const before = this.db.prepare('SELECT * FROM tracker_entries WHERE user_id = ? AND service = ? AND remote_id = ?').get(userId, key, remoteId) as
        EntryRow | undefined;
      // synced_at stays empty: the next push or sync treats it as first seen.
      this.saveEntry(userId, key, r, seriesId, 'manual', before?.imported ?? 1, null);
      this.db.prepare('UPDATE tracker_entries SET synced_at = NULL WHERE user_id = ? AND service = ? AND remote_id = ?').run(userId, key, remoteId);
    });
    if (remoteId === null) return;
    await this.pushSeries(userId, seriesId, ['matched']);
    this.background(this.sync(userId, key));
  }
}

function remoteIdFor(key: ServiceKey, seriesId: number, list: SeriesIds[]): number | null {
  const s = list.find((x) => x.id === seriesId);
  if (!s) return null;
  return key === 'anilist' ? s.ids.anilist : s.ids.mal;
}

/** "chapter 12, Reading" for the log. */
function describe(c: Change): string {
  const parts: string[] = [];
  if (c.progress !== undefined) parts.push(`chapter ${c.progress}`);
  if (c.status) parts.push(c.status);
  if (c.score !== undefined) parts.push(c.score === null ? 'rating cleared' : `rated ${c.score}`);
  return parts.join(', ');
}

/** Progress to send, and the status that goes with it: reading again, or completed at the last chapter. */
function progressChange(r: { status: Status | null; total_chapters: number | null }, mine: number): Change {
  const out: Change = { progress: mine };
  if (r.total_chapters && mine >= r.total_chapters) {
    if (r.status !== 'completed') out.status = 'completed';
  } else if (r.status !== 'reading' && r.status !== 'completed') out.status = 'reading';
  return out;
}
