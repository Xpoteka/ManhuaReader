/** A fake ManhuaScraper content API and a ManhuaReader server on random ports, for the tests. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createApp } from '../app.ts';
import { ITERATIONS } from '../auth.ts';
import { openDb } from '../db.ts';
import type { ReaderExport, Series, SeriesIds } from '../scraper.ts';
import type { TrackerUrls } from '../trackers.ts';

ITERATIONS.value = 1000; // fast hashing in tests

export const KEY = 'k'.repeat(32);

const ch = (id: number, number: number, pages = 3, title: string | null = null) => ({
  id, number, title, volume: null, label: `Chapter ${number}`, pages, published_at: '2026-12-01T00:00:00+00:00',
});

export function library(): Series[] {
  return [
    { id: 1, title: 'Night Garden', cover: '/api/content/series/1/cover', poster: null, type: 'Manhwa', status: 'ongoing', year: '2024', genres: ['Adult'], adult: true, latest_chapter: 1, chapter_list: [ch(10, 1, 2)] },
    { id: 2, title: 'Paged Saga', cover: '/api/content/series/2/cover', poster: '/api/content/series/2/art/poster?v=a', type: 'Manhwa', status: 'ongoing', year: '2024', genres: ['Action'], adult: false, latest_chapter: 2, chapter_list: [ch(20, 1, 5), ch(21, 2, 5)] },
    { id: 3, title: 'Tower of Tests', cover: '/api/content/series/3/cover', poster: null, type: 'Manhwa', status: 'ongoing', year: '2024', genres: ['Action'], adult: false, latest_chapter: 3, chapter_list: [ch(30, 1, 4, 'The Weakest Hunter'), ch(31, 2, 4), ch(32, 3, 4)] },
    { id: 4, title: 'Waiting', cover: '/api/content/series/4/cover', poster: null, type: 'Manhua', status: 'ongoing', year: null, genres: [], adult: false, latest_chapter: null, chapter_list: [] },
  ];
}

/** The list-site ids ManhuaScraper 3.1.0 knows: Tower of Tests is AniList 1003, Paged Saga is MyAnimeList 2002. Null: a 3.0.0 server (no /ids). */
export function seriesIds(series: Series[]): SeriesIds[] {
  return series.map((s) => ({
    id: s.id, title: s.title, alt_titles: s.id === 2 ? ['Paged Story'] : [], adult: s.adult,
    ids: { anilist: s.id === 3 ? 1003 : null, mal: s.id === 2 ? 2002 : null, mangadex: null, mangaupdates: null },
  }));
}

export type Fake = { url: string; calls: string[]; keys: string[]; series: Series[]; ids: SeriesIds[] | null; export: ReaderExport; close: () => Promise<void> };

export async function fakeScraper(): Promise<Fake> {
  const fake = {
    calls: [] as string[],
    keys: [] as string[],
    series: library(),
    ids: null as SeriesIds[] | null,
    export: { app: 'ManhuaScraper', version: '3.0.0', users: [], progress: [], shelf: [] } as ReaderExport,
  };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    fake.calls.push(`${req.method} ${url.pathname}${url.search}`);
    fake.keys.push(String(req.headers['x-api-key'] ?? ''));
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers['x-api-key'] !== KEY) return json(401, { detail: 'Log in first' });
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if (p === '/api/content/server') return json(200, { app: 'ManhuaScraper', version: '3.0.0', api: 1 });
    if (p === '/api/content/reader-export') return json(200, fake.export);
    if (p === '/api/content/ids') return fake.ids ? json(200, fake.ids) : json(404, { detail: 'Not Found' });
    if (p === '/api/content/series') {
      const all = url.searchParams.get('all') === 'true';
      return json(200, fake.series.filter((s) => all || s.chapter_list.length));
    }
    if (p === '/api/content/updates') {
      const only = url.searchParams.get('series');
      const ids = only === null ? null : only.split(',').filter(Boolean).map(Number);
      const out = fake.series
        .filter((s) => !ids || ids.includes(s.id))
        .flatMap((s) => s.chapter_list.map((c) => ({ ...c, series_id: s.id, series_title: s.title, adult: s.adult, cover: s.cover, poster: s.poster, downloaded_at: '2026-12-05T00:00:00+00:00' })))
        .reverse()
        .slice(0, Number(url.searchParams.get('limit') ?? 50));
      return json(200, out);
    }
    if ((m = /^\/api\/content\/series\/(\d+)$/.exec(p))) {
      const s = fake.series.find((x) => x.id === Number(m![1]));
      if (!s) return json(404, { detail: 'Series not found' });
      return json(200, {
        ...s, description: 'A test', authors: ['A'], artists: [], alt_titles: [], url: null, total_chapters: s.chapter_list.length + 1,
        banner: `/api/content/series/${s.id}/art/banner?v=b`, color: null, score: 80, rating: null, popularity: null, favourites: null,
        start_date: null, end_date: null, volumes: null, publishers: [],
        tags: [{ name: 'Dungeon', rank: 90, category: null, spoiler: false, description: null, adult: false }, { name: 'Nudity', rank: 50, category: null, spoiler: false, description: null, adult: true }],
        characters: [{ name: 'Jin', native: null, role: 'Main', image: `/api/content/series/${s.id}/art/character-0?v=c`, url: null }],
        staff: [], links: [], metadata: 'ready',
        relations: [
          { relation: 'Sequel', title: 'Next', type: null, format: null, image: null, url: null, series_id: 2, adult: false },
          { relation: 'Side story', title: 'Spicy', type: null, format: null, image: null, url: null, series_id: null, adult: true },
          { relation: 'Prequel', title: 'Night Garden', type: null, format: null, image: null, url: null, series_id: 1, adult: false },
        ],
      });
    }
    if ((m = /^\/api\/content\/series\/(\d+)\/(cover|art\/[\w-]+)$/.exec(p))) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' });
      return res.end(Buffer.from(`image ${m[1]} ${m[2]}`));
    }
    if ((m = /^\/api\/content\/chapters\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      const s = fake.series.find((x) => x.chapter_list.some((c) => c.id === id));
      if (!s) return json(404, { detail: 'Chapter not found' });
      const i = s.chapter_list.findIndex((c) => c.id === id);
      const c = s.chapter_list[i];
      return json(200, {
        ...c, series_id: s.id, series_title: s.title, adult: s.adult, version: 'v1', pages: c.pages,
        page_list: Array.from({ length: c.pages ?? 0 }, (_x, k) => ({ index: k, width: 100, height: 200, url: `/api/content/chapters/${id}/pages/${k}?v=v1` })),
        prev: s.chapter_list[i - 1] ?? null, next: s.chapter_list[i + 1] ?? null,
      });
    }
    if ((m = /^\/api\/content\/chapters\/(\d+)\/pages\/(\d+)$/.exec(p))) {
      const etag = `"v1-${m[2]}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', ETag: etag, 'Cache-Control': 'private, max-age=2592000, immutable' });
      return res.end(Buffer.from(`page ${m[1]}/${m[2]}`));
    }
    if ((m = /^\/api\/content\/chapters\/(\d+)\/file$/.exec(p))) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.comicbook+zip', 'Content-Disposition': 'attachment; filename="c.cbz"' });
      return res.end(Buffer.from('PK'));
    }
    json(404, { detail: 'Not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(fake, { url, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) });
}

export type Reader = {
  url: string;
  app: ReturnType<typeof createApp>;
  call: (method: string, path: string, opts?: { token?: string | null; body?: unknown; headers?: Record<string, string> }) => Promise<{ status: number; body: any; headers: Headers }>;
  close: () => Promise<void>;
};

export async function readerServer(scraper: Fake | null, opts: { webRoot?: string; apiKey?: string; dbPath?: string; trackerUrls?: TrackerUrls } = {}): Promise<Reader> {
  const app = createApp({
    db: openDb(opts.dbPath ?? ':memory:'), version: '0.5.0', webRoot: opts.webRoot ?? null, scraperUrl: scraper?.url ?? '',
    scraperApiKey: opts.apiKey ?? (scraper ? KEY : ''), cacheMs: 0, trackerUrls: opts.trackerUrls, listPushDelayMs: 0,
  });
  const server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: Reader['call'] = async (method, path, o = {}) => {
    const headers: Record<string, string> = { ...o.headers };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body, headers: res.headers };
  };
  return {
    url, app, call,
    close: () => new Promise<void>((r) => {
      server.close(() => {
        app.close();
        app.db.close();
        r();
      });
      server.closeAllConnections();
    }),
  };
}

/** Creates the first admin (setup) and a reader; returns their tokens. */
export async function twoUsers(r: Reader): Promise<{ admin: string; reader: string; readerId: number }> {
  const setup = await r.call('POST', '/api/setup', { body: { username: 'owner', password: 'owner-pass' } });
  if (setup.status !== 200) throw new Error(JSON.stringify(setup.body));
  const admin = setup.body.token;
  const added = await r.call('POST', '/api/users', { token: admin, body: { username: 'alice', password: 'alice-pass' } });
  if (added.status !== 201) throw new Error(JSON.stringify(added.body));
  const login = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
  return { admin, reader: login.body.token, readerId: added.body.id };
}
