/**
 * ManhuaScraper, optional (1.0.0). ManhuaReader reads the library folders itself and needs nothing
 * from ManhuaScraper. When an admin connects one (address and API key), it adds things outside a
 * reader's job: requests for new series, which chapters are still downloading or missing, and when
 * the next chapter is expected. Everything here fails soft: without ManhuaScraper the app simply
 * doesn't show these.
 */
import { HttpError } from './http.ts';

export type ScraperConfig = { url: string; apiKey: string };

export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  const url = new URL(s);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'The address must start with http:// or https://');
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

type Cached<T> = { at: number; value: Promise<T> };

export class Scraper {
  config: () => ScraperConfig;
  private seriesCache = new Map<number, Cached<ScraperSeries | null>>();

  constructor(config: () => ScraperConfig) {
    this.config = config;
  }

  get configured(): boolean {
    const c = this.config();
    return !!(c.url && c.apiKey);
  }

  forget(): void {
    this.seriesCache.clear();
  }

  private async fetch(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<Response> {
    const { url, apiKey } = this.config();
    if (!url || !apiKey) throw new HttpError(503, 'ManhuaScraper is not connected. An admin can connect it in Settings.');
    try {
      return await fetch(`${url}${path}`, {
        method: init.method ?? 'GET',
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(init.timeout ?? 15_000),
        redirect: 'error',
      });
    } catch {
      throw new HttpError(502, `Can't reach ManhuaScraper at ${url}`);
    }
  }

  private async json<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> {
    const res = await this.fetch(path, init);
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'ManhuaScraper refused the API key. An admin pastes the current one in Settings.');
    const body = (await res.json().catch(() => null)) as T;
    return { status: res.status, body };
  }

  /** Checks the address and key: ManhuaScraper's version. */
  async test(): Promise<{ app: string; version: string }> {
    const { status, body } = await this.json<{ version?: string }>('/api/status');
    if (status !== 200 || !body?.version) throw new HttpError(502, `That address did not answer like ManhuaScraper (${status})`);
    return { app: 'ManhuaScraper', version: body.version };
  }

  /** Add a series by its MangaUpdates or MangaDex id and download everything. Returns ManhuaScraper's id. */
  async addSeries(indexer: 'mangaupdates' | 'mangadex', indexerId: string): Promise<{ id: number; existed: boolean }> {
    const { status, body } = await this.json<{ id?: number; detail?: { series_id?: number; message?: string } | string }>('/api/series', {
      method: 'POST',
      body: { indexer, indexer_id: indexerId, monitor: 'all' },
    });
    if (status === 201 && typeof (body as { id?: number }).id === 'number') return { id: (body as { id: number }).id, existed: false };
    const detail = (body as { detail?: unknown })?.detail;
    if (status === 409 && detail && typeof detail === 'object' && typeof (detail as { series_id?: number }).series_id === 'number') {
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
      if (status !== 200 || !body) throw new HttpError(502, `ManhuaScraper answered ${status}`);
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

  /** ManhuaScraper's release calendar between two dates. */
  async calendar(start: string, end: string): Promise<unknown> {
    const { status, body } = await this.json(`/api/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
    if (status !== 200) throw new HttpError(502, `ManhuaScraper answered ${status}`);
    return body;
  }
}
