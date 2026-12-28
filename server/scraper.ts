/**
 * ManhuaScraper, optional (1.0.0). ManhuaReader reads the library folders itself and needs nothing
 * from ManhuaScraper. When an admin connects one (address and API key), it adds things outside a
 * reader's job: requests for new series, which chapters are still downloading or missing, and when
 * the next chapter is expected. Everything here fails soft: without ManhuaScraper the app simply
 * doesn't show these.
 */
import { HttpError } from './http.ts';
import { msg } from './i18n.ts';

export type ScraperConfig = { url: string; apiKey: string };

export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  const url = new URL(s);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, msg('The address must start with http:// or https://'));
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api(\/.*)?$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** What ManhuaScraper says about one of its series (GET /api/series/{id}, trimmed). */
export type ScraperSeries = {
  id: number;
  title: string;
  monitored: boolean;
  missing: number;
  queued: number;
  downloading: number;
  locked: number;
  latest_chapter: number | null;
  forecast: {
    status: string;
    next_chapter: number | null;
    next_at: string | null;
    next_kind: string | null;
    rhythm: string | null;
    overdue_days: number | null;
    last_release_at: string | null;
  } | null;
};

/** A metadata site ManhuaScraper looks series up on (its "indexers": MangaUpdates first, then the others it uses). */
export type ScraperIndexer = { key: string; name: string };

/** A search result of one of those sites (GET /api/indexer/search, trimmed). */
export type ScraperFound = {
  indexer: string;
  indexer_id: string;
  title: string;
  alt_titles: string[];
  year: string | null;
  type: string | null;
  /** A picture on the web. */
  cover: string | null;
  /** The site doesn't let other pages show its pictures (MangaDex): this one is fetched through ManhuaScraper. */
  cover_proxied: boolean;
  url: string | null;
  description: string | null;
  latest_chapter: number | null;
  adult: boolean;
  /** ManhuaScraper's own id, when it has the series already. */
  library_id: number | null;
};

/** How ManhuaScraper names an indexer in its API: also what a request is kept under. */
export const INDEXER_KEY = /^[a-z][a-z0-9_-]{0,39}$/;

type Cached<T> = { at: number; value: Promise<T> };
const dayGap = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / DAY_MS;

type CalendarEntryCache = { data: unknown; at: number; pending?: Promise<unknown> };

const DAY_MS = 86_400_000;
const CALENDAR_CACHE_MAX = 16;

export class Scraper {
  config: () => ScraperConfig;
  /** How long a cached calendar answers without a background refresh (ms). */
  calendarFreshMs = 120_000;
  /** How long a stale cached calendar still answers immediately while refreshing in the background (ms). */
  calendarStaleMs = 900_000;
  private seriesCache = new Map<number, Cached<ScraperSeries | null>>();
  private indexerCache: Cached<ScraperIndexer[]> | null = null;
  private calendarCache = new Map<string, CalendarEntryCache>();

  constructor(config: () => ScraperConfig) {
    this.config = config;
  }

  /** Standard date range the apps ask for (2 days back, 36 days ahead, UTC). */
  static calendarWindow(now = Date.now()): [string, string] {
    return [new Date(now - 2 * DAY_MS).toISOString().slice(0, 10), new Date(now + 36 * DAY_MS).toISOString().slice(0, 10)];
  }

  get configured(): boolean {
    const c = this.config();
    return !!(c.url && c.apiKey);
  }

  forget(): void {
    this.seriesCache.clear();
    this.indexerCache = null;
    this.calendarCache.clear();
  }

  private async fetch(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<Response> {
    const { url, apiKey } = this.config();
    if (!url || !apiKey) throw new HttpError(503, msg('ManhuaScraper is not connected. An admin can connect it in Settings.'));
    try {
      return await fetch(`${url}${path}`, {
        method: init.method ?? 'GET',
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(init.timeout ?? 15_000),
        redirect: 'error',
      });
    } catch {
      throw new HttpError(502, msg('Can\'t reach ManhuaScraper at {url}', { url }));
    }
  }

  private async json<T>(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<{ status: number; body: T }> {
    const res = await this.fetch(path, init);
    if (res.status === 401 || res.status === 403) throw new HttpError(502, msg('ManhuaScraper refused the API key. An admin pastes the current one in Settings.'));
    const body = (await res.json().catch(() => null)) as T;
    return { status: res.status, body };
  }

  /** Checks the address and key: ManhuaScraper's version. */
  async test(): Promise<{ app: string; version: string }> {
    const { status, body } = await this.json<{ version?: string }>('/api/status');
    if (status !== 200 || !body?.version) throw new HttpError(502, msg('That address did not answer like ManhuaScraper ({status})', { status }));
    return { app: 'ManhuaScraper', version: body.version };
  }

  /**
   * The metadata sites ManhuaScraper uses, the main one first (1.18.0); kept for five minutes. Which ones
   * there are is ManhuaScraper's business (an admin turns them on there, some with a key of their own).
   */
  indexers(): Promise<ScraperIndexer[]> {
    const hit = this.indexerCache;
    if (hit && Date.now() - hit.at < 300_000) return hit.value;
    const value = (async () => {
      type One = { key?: unknown; name?: unknown };
      const { status, body } = await this.json<(One & { all?: One[] }) | null>('/api/indexer');
      if (status !== 200 || !body || typeof body.key !== 'string') throw new HttpError(502, msg('ManhuaScraper answered {status}', { status }));
      const list = Array.isArray(body.all) && body.all.length ? body.all : [body];
      const out: ScraperIndexer[] = [];
      for (const x of list) {
        if (typeof x?.key !== 'string' || !INDEXER_KEY.test(x.key) || out.some((o) => o.key === x.key)) continue;
        out.push({ key: x.key, name: typeof x.name === 'string' && x.name.trim() ? x.name.trim() : x.key });
      }
      if (!out.length) throw new HttpError(502, msg('ManhuaScraper named no metadata site'));
      return out;
    })();
    const entry = { at: Date.now(), value };
    this.indexerCache = entry;
    value.catch(() => {
      if (this.indexerCache === entry) this.indexerCache = null;
    });
    return value;
  }

  /** Searches one of ManhuaScraper's metadata sites by title (or a pasted link to a series' page there). */
  async search(q: string, indexer: string): Promise<ScraperFound[]> {
    const { status, body } = await this.json<unknown>(`/api/indexer/search?q=${encodeURIComponent(q)}&indexer=${encodeURIComponent(indexer)}`, {
      timeout: 30_000,
    });
    if (status !== 200 || !Array.isArray(body)) {
      const detail = (body as { detail?: unknown } | null)?.detail;
      throw new HttpError(502, typeof detail === 'string' && detail ? detail : msg('ManhuaScraper answered {status}', { status }));
    }
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const out: ScraperFound[] = [];
    for (const r of body as Record<string, unknown>[]) {
      const id = typeof r?.indexer_id === 'string' || typeof r?.indexer_id === 'number' ? String(r.indexer_id) : '';
      const title = text(r?.title);
      if (!id || !title) continue;
      // a picture ManhuaScraper would fetch itself comes as its own path, with the picture's address inside
      let cover = text(r.cover_url);
      let proxied = false;
      if (cover?.startsWith('/api/indexer/image?')) {
        cover = new URLSearchParams(cover.slice(cover.indexOf('?') + 1)).get('url');
        proxied = true;
      }
      if (cover && !/^https:\/\//i.test(cover)) cover = null;
      out.push({
        indexer: text(r.indexer) ?? indexer,
        indexer_id: id,
        title,
        alt_titles: Array.isArray(r.alt_titles) ? r.alt_titles.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [],
        year: r.year === null || r.year === undefined ? null : String(r.year).slice(0, 10) || null,
        type: text(r.type),
        cover,
        cover_proxied: proxied && !!cover,
        url: text(r.url),
        description: text(r.description),
        latest_chapter: typeof r.latest_chapter === 'number' && Number.isFinite(r.latest_chapter) ? r.latest_chapter : null,
        adult: !!r.adult,
        library_id: typeof r.library_id === 'number' ? r.library_id : null,
      });
    }
    return out;
  }

  /** A picture of a site that only shows them on its own pages, fetched by ManhuaScraper (which checks the address). */
  async image(indexer: string, url: string): Promise<{ data: Buffer; type: string }> {
    const res = await this.fetch(`/api/indexer/image?indexer=${encodeURIComponent(indexer)}&url=${encodeURIComponent(url)}`, { timeout: 20_000 });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (res.status !== 200 || !type.startsWith('image/') || type === 'image/svg+xml') throw new HttpError(404, msg('No such picture'));
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > 8_000_000) throw new HttpError(404, msg('No such picture'));
    return { data, type };
  }

  /** Add a series by its id on one of ManhuaScraper's metadata sites and download everything. Returns ManhuaScraper's id. */
  async addSeries(indexer: string, indexerId: string): Promise<{ id: number; existed: boolean }> {
    const { status, body } = await this.json<{ id?: number; detail?: { series_id?: number; message?: string } | string }>('/api/series', {
      method: 'POST',
      body: { indexer, indexer_id: indexerId, monitor: 'all' },
    });
    if (status === 201 && typeof (body as { id?: number }).id === 'number') {
      this.calendarCache.clear();
      return { id: (body as { id: number }).id, existed: false };
    }
    const detail = (body as { detail?: unknown })?.detail;
    if (status === 409 && detail && typeof detail === 'object' && typeof (detail as { series_id?: number }).series_id === 'number') {
      this.calendarCache.clear();
      return { id: (detail as { series_id: number }).series_id, existed: true };
    }
    const msg = typeof detail === 'string' ? detail : ((detail as { message?: string })?.message ?? `ManhuaScraper answered ${status}`);
    throw new HttpError(502, msg);
  }

  /** One of ManhuaScraper's series, trimmed to what a reader cares about; cached for 10 minutes. */
  series(id: number, fresh = false): Promise<ScraperSeries | null> {
    const hit = this.seriesCache.get(id);
    if (!fresh && hit && Date.now() - hit.at < 600_000) return hit.value;
    const value = (async () => {
      const { status, body } = await this.json<Record<string, any>>(`/api/series/${id}`);
      if (status === 404) return null;
      if (status !== 200 || !body) throw new HttpError(502, msg('ManhuaScraper answered {status}', { status }));
      const f = body.forecast;
      return {
        id: body.id,
        title: body.title,
        monitored: !!body.monitored,
        missing: Number(body.missing_count ?? 0),
        queued: Number(body.queued_count ?? 0) + Number(body.retrying_count ?? 0),
        downloading: Array.isArray(body.chapters) ? body.chapters.filter((c: { state?: string }) => c.state === 'downloading').length : 0,
        locked: Number(body.locked_count ?? 0),
        latest_chapter: body.latest_chapter ?? null,
        forecast: f
          ? {
              status: f.status,
              next_chapter: f.next_chapter ?? null,
              next_at: f.next_at ?? null,
              next_kind: f.next_kind ?? null,
              rhythm: f.rhythm ?? null,
              overdue_days: f.overdue_days ?? null,
              last_release_at: f.last_release_at ?? null,
            }
          : null,
      };
    })();
    this.seriesCache.set(id, { at: Date.now(), value });
    value.catch(() => this.seriesCache.delete(id));
    return value;
  }

  /**
   * ManhuaScraper's release calendar between two dates. Kept in memory with stale-while-revalidate so
   * opening the Calendar answers immediately instead of waiting on ManhuaScraper; `fresh` forces a live fetch.
   */
  calendar(start: string, end: string, fresh = false): Promise<unknown> {
    const key = `${start}:${end}`;
    const load = (): Promise<unknown> => {
      const existing = this.calendarCache.get(key);
      if (existing?.pending) return existing.pending;
      const pending = (async () => {
        const { status, body } = await this.json(`/api/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
        if (status !== 200) throw new HttpError(502, msg('ManhuaScraper answered {status}', { status }));
        return body;
      })();
      const entry: CalendarEntryCache = existing ? { ...existing, pending } : { data: undefined, at: 0, pending };
      this.calendarCache.delete(key);
      this.calendarCache.set(key, entry);
      while (this.calendarCache.size > CALENDAR_CACHE_MAX) {
        const oldest = this.calendarCache.keys().next().value as string;
        if (oldest === key) break;
        this.calendarCache.delete(oldest);
      }
      pending.then(
        (data) => {
          if (this.calendarCache.get(key) === entry) this.calendarCache.set(key, { data, at: Date.now() });
        },
        () => {
          if (this.calendarCache.get(key) === entry) {
            if (entry.at > 0) this.calendarCache.set(key, { data: entry.data, at: entry.at });
            else this.calendarCache.delete(key);
          }
        },
      );
      return pending;
    };
    const hit = this.calendarCache.get(key);
    if (!fresh && hit && hit.at > 0) {
      const age = Date.now() - hit.at;
      if (age < this.calendarFreshMs) return Promise.resolve(hit.data);
      if (age < this.calendarStaleMs) {
        void load().catch(() => {});
        return Promise.resolve(hit.data);
      }
    }
    if (!fresh) {
      // Past midnight the same weeks start a day later: yesterday's answer holds nearly all of them, so it
      // answers while today's is fetched (1.46.0)
      const near = [...this.calendarCache].find(([k, e]) => {
        const [s, u] = k.split(':');
        return e.at > 0 && Date.now() - e.at < this.calendarStaleMs && dayGap(s, start) <= 1 && dayGap(u, end) <= 1;
      });
      if (near) {
        void load().catch(() => {});
        return Promise.resolve(near[1].data);
      }
    }
    return load();
  }

  /** Keeps the standard calendar window warm in the background, failing soft. */
  warmCalendar(now = Date.now(), fresh = false): Promise<void> {
    if (!this.configured) return Promise.resolve();
    const [start, end] = Scraper.calendarWindow(now);
    return this.calendar(start, end, fresh).then(
      () => undefined,
      () => undefined,
    );
  }
}
