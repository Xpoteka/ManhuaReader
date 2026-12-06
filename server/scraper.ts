/**
 * ManhuaScraper as a content source: its read-only content API (`/api/content/*`, ManhuaScraper
 * 3.0.0 and later), with its API key. ManhuaScraper keeps no accounts or reading state for us.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { HttpError } from './http.ts';

export const CONTENT_PREFIX = '/api/content/';
/** The oldest ManhuaScraper with the content API. */
export const MIN_SCRAPER_VERSION = '3.0.0';

export type Chapter = {
  id: number;
  number: number;
  title: string | null;
  volume: string | null;
  label: string;
  pages: number | null;
  published_at: string | null;
};

export type Series = {
  id: number;
  title: string;
  cover: string;
  poster: string | null;
  type: string | null;
  status: string;
  year: string | null;
  genres: string[];
  adult: boolean;
  latest_chapter: number | null;
  chapter_list: Chapter[];
};

export type ChapterDetail = Chapter & {
  series_id: number;
  series_title: string;
  adult: boolean;
  version: string;
  page_list: { index: number; width: number | null; height: number | null; url: string }[];
  prev: Chapter | null;
  next: Chapter | null;
};

export type Update = Chapter & { series_id: number; series_title: string; adult: boolean; cover: string; poster: string | null; downloaded_at: string | null };

export type ScraperConfig = { url: string; apiKey: string };

/** A series' ids on the list sites (ManhuaScraper 3.1.0's /api/content/ids). Null when unknown. */
export type SeriesIds = {
  id: number;
  title: string;
  alt_titles: string[];
  adult: boolean;
  ids: { anilist: number | null; mal: number | null; mangadex: string | null; mangaupdates: number | null };
};

/** A ManhuaScraper path ("/api/content/series/3/cover") as a path of this server ("/api/series/3/cover"). */
export function localPath<T extends string | null | undefined>(path: T): T {
  if (typeof path !== 'string') return path;
  return (path.startsWith(CONTENT_PREFIX) ? `/api/${path.slice(CONTENT_PREFIX.length)}` : path) as T;
}

export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  const url = new URL(s);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'The address must start with http:// or https://');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api(\/.*)?$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

type Cached<T> = { at: number; value: Promise<T> };

export class Scraper {
  config: () => ScraperConfig;
  /** How long the library list is reused (ms). New downloads show up after this. */
  ttl: number;
  private library: Cached<Series[]> | null = null;
  private chapters = new Map<number, Cached<ChapterDetail>>();
  private idList: Cached<SeriesIds[]> | null = null;

  constructor(config: () => ScraperConfig, ttl = 15_000) {
    this.config = config;
    this.ttl = ttl;
  }

  get configured(): boolean {
    const c = this.config();
    return !!(c.url && c.apiKey);
  }

  forget(): void {
    this.library = null;
    this.idList = null;
    this.chapters.clear();
  }

  private async fetch(path: string, init: { headers?: Record<string, string>; timeout?: number } = {}): Promise<Response> {
    const { url, apiKey } = this.config();
    if (!url || !apiKey) throw new HttpError(503, 'ManhuaReader is not connected to ManhuaScraper yet. An admin sets its address and API key in Settings.');
    let res: Response;
    try {
      res = await fetch(`${url}${path}`, {
        headers: { 'X-Api-Key': apiKey, Accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(init.timeout ?? 30_000),
        redirect: 'error',
      });
    } catch {
      throw new HttpError(502, `Can't reach ManhuaScraper at ${url}`);
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'ManhuaScraper refused the API key. An admin pastes the current one in Settings.');
    if (res.status === 404 && path === '/api/content/server') throw new HttpError(502, `ManhuaScraper at ${url} is too old: update it to ${MIN_SCRAPER_VERSION} or later.`);
    return res;
  }

  async json<T>(path: string): Promise<T> {
    const res = await this.fetch(path);
    if (res.status === 404) {
      let detail = 'Not found';
      try {
        detail = ((await res.json()) as { detail?: string }).detail ?? detail;
      } catch {
        // not JSON
      }
      throw new HttpError(404, detail);
    }
    if (!res.ok) {
      let detail = `ManhuaScraper answered ${res.status}`;
      try {
        const d = ((await res.json()) as { detail?: unknown }).detail;
        if (typeof d === 'string') detail = d;
      } catch {
        // not JSON
      }
      throw new HttpError(res.status >= 500 ? res.status : 502, detail);
    }
    return (await res.json()) as T;
  }

  server(): Promise<{ app: string; version: string; api: number }> {
    return this.json('/api/content/server');
  }

  /** Every series (also those without downloads), each with its downloaded chapters. Cached briefly. */
  allSeries(fresh = false): Promise<Series[]> {
    const now = Date.now();
    if (fresh || !this.library || now - this.library.at > this.ttl) {
      const value = this.json<Series[]>('/api/content/series?all=true');
      this.library = { at: now, value };
      value.catch(() => {
        if (this.library?.value === value) this.library = null;
      });
    }
    return this.library.value;
  }

  async seriesById(id: number): Promise<Series | null> {
    let found = (await this.allSeries()).find((s) => s.id === id);
    if (!found) found = (await this.allSeries(true)).find((s) => s.id === id);
    return found ?? null;
  }

  /** The series of a chapter, from the library list (fetched again once when the chapter is new). */
  async seriesOfChapter(chapterId: number): Promise<Series | null> {
    const find = (list: Series[]) => list.find((s) => s.chapter_list.some((c) => c.id === chapterId)) ?? null;
    return find(await this.allSeries()) ?? find(await this.allSeries(true));
  }

  /**
   * Every series with its AniList, MyAnimeList, MangaDex and MangaUpdates ids, for matching readers'
   * lists. ManhuaScraper 3.0.0 has no /ids: then titles only (ids null). Cached for a few minutes.
   */
  seriesIds(fresh = false): Promise<SeriesIds[]> {
    const now = Date.now();
    if (fresh || !this.idList || now - this.idList.at > Math.max(this.ttl, 300_000)) {
      const value = this.json<SeriesIds[]>('/api/content/ids').catch(async (e) => {
        if (!(e instanceof HttpError) || e.status !== 404) throw e;
        return (await this.allSeries()).map((s) => ({
          id: s.id, title: s.title, alt_titles: [], adult: s.adult,
          ids: { anilist: null, mal: null, mangadex: null, mangaupdates: null },
        }));
      });
      this.idList = { at: now, value };
      value.catch(() => {
        if (this.idList?.value === value) this.idList = null;
      });
    }
    return this.idList.value;
  }

  seriesDetail(id: number): Promise<Record<string, unknown> & Series> {
    return this.json(`/api/content/series/${id}`);
  }

  updates(limit: number, seriesIds?: number[]): Promise<Update[]> {
    const only = seriesIds ? `&series=${seriesIds.join(',')}` : '';
    return this.json(`/api/content/updates?limit=${limit}${only}`);
  }

  chapter(id: number): Promise<ChapterDetail> {
    const now = Date.now();
    const hit = this.chapters.get(id);
    if (hit && now - hit.at < this.ttl * 4) return hit.value;
    const value = this.json<ChapterDetail>(`/api/content/chapters/${id}`);
    if (this.chapters.size > 500) this.chapters.clear();
    this.chapters.set(id, { at: now, value });
    value.catch(() => this.chapters.delete(id));
    return value;
  }

  exportReaderState(): Promise<ReaderExport> {
    return this.json('/api/content/reader-export');
  }

  /** Streams an image or file of the content API to the client, with its caching headers. */
  async pipe(path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const headers: Record<string, string> = { Accept: '*/*' };
    const inm = req.headers['if-none-match'];
    if (typeof inm === 'string') headers['If-None-Match'] = inm;
    const upstream = await this.fetch(path, { headers, timeout: 120_000 });
    if (upstream.status === 404) throw new HttpError(404, 'Not found');
    if (upstream.status !== 200 && upstream.status !== 304) throw new HttpError(502, `ManhuaScraper answered ${upstream.status}`);
    const out: Record<string, string> = {};
    for (const h of ['content-type', 'content-length', 'etag', 'cache-control', 'last-modified', 'content-disposition']) {
      const v = upstream.headers.get(h);
      if (v) out[h] = v;
    }
    res.writeHead(upstream.status, out);
    if (upstream.status === 304 || req.method === 'HEAD' || !upstream.body) {
      res.end();
      await upstream.body?.cancel();
      return;
    }
    await pipeline(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream), res);
  }
}

export type ReaderExport = {
  app: string;
  version: string;
  users: { id: number; username: string; password_hash: string | null; role: string; allow_adult: boolean; show_adult: boolean | null; created_at: string | null }[];
  progress: { user_id: number; chapter_id: number; series_id: number; page: number; pages: number | null; completed: boolean; updated_at: string | null }[];
  shelf: { user_id: number; series_id: number; added_at: string | null }[];
};
