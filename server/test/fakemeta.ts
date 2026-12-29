/** Stand-ins for AniList, MangaUpdates and MangaDex (metadata) and an optional ManhuaScraper, for the tests. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { MetadataUrls } from '../metadata.ts';
import { png } from './fixtures.ts';

type AniMedia = Record<string, any>;

async function listen(handler: (req: IncomingMessage, res: ServerResponse, body: string) => unknown): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => void handler(req, res, body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export type FakeMeta = {
  url: string;
  urls: MetadataUrls;
  calls: string[];
  /** AniList entries by id. */
  anilist: Map<number, AniMedia>;
  /** MangaUpdates series by id. */
  mangaupdates: Map<number, AniMedia>;
  close: () => Promise<void>;
};

export async function fakeMeta(): Promise<FakeMeta> {
  const calls: string[] = [];
  const anilist = new Map<number, AniMedia>();
  const mangaupdates = new Map<number, AniMedia>();
  const staff = new Map<number, AniMedia>();
  const authors = new Map<number, AniMedia>();
  const publishers = new Map<number, AniMedia>();
  const s = await listen((req, res, body) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if ((m = /^\/img\/([\w.-]+)$/.exec(p))) {
      calls.push(`image ${m[1]}`);
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(png(10, 10, m[1]));
    }
    if (p === '/anilist') {
      const { variables: v, query } = JSON.parse(body || '{}') as { variables: Record<string, unknown>; query: string };
      if (query.includes('staff(search')) {
        calls.push(`anilist staff search ${v.q}`);
        const q = String(v.q).toLowerCase();
        return json(res, 200, { data: { Page: { staff: [...staff.values()].filter((x) => x.name.full.toLowerCase() === q) } } });
      }
      if (query.includes('Staff(id')) {
        // one request asks for four pages of their works, each under its own name (p1 with their facts)
        calls.push(`anilist staff ${v.id}`);
        const hit = staff.get(Number(v.id));
        if (!hit) return json(res, 404, { data: { p1: null, p2: null, p3: null, p4: null }, errors: [{ message: 'Not Found.', status: 404 }] });
        const edges = (hit.staffMedia?.edges ?? []) as AniMedia[];
        const page = (n: number) => ({ id: hit.id, staffMedia: { edges: edges.slice((n - 1) * 25, n * 25) } });
        return json(res, 200, { data: { p1: { ...hit, ...page(1) }, p2: page(2), p3: page(3), p4: page(4) } });
      }
      if (typeof v.q === 'string') {
        calls.push(`anilist search ${v.q}`);
        const q = v.q.toLowerCase();
        const media = [...anilist.values()].filter((x) =>
          [x.title?.english, x.title?.romaji, ...(x.synonyms ?? [])].some((t) => typeof t === 'string' && t.toLowerCase().includes(q)),
        );
        return json(res, 200, { data: { Page: { media } } });
      }
      const hit = v.id ? anilist.get(Number(v.id)) : [...anilist.values()].find((x) => x.idMal === Number(v.mal));
      calls.push(`anilist ${v.id ? `id ${v.id}` : `mal ${v.mal}`}`);
      if (!hit) return json(res, 404, { data: { Media: null }, errors: [{ message: 'Not Found.', status: 404 }] });
      return json(res, 200, { data: { Media: hit } });
    }
    if (p === '/mu/series/search') {
      const q = String((JSON.parse(body || '{}') as { search?: string }).search ?? '').toLowerCase();
      calls.push(`mangaupdates search ${q}`);
      const results = [...mangaupdates.values()]
        .filter((r) => [r.title, ...(r.associated ?? []).map((a: AniMedia) => a.title)].some((t) => typeof t === 'string' && t.toLowerCase().includes(q)))
        .map((record) => ({ record, hit_title: record.title }));
      return json(res, 200, { results });
    }
    if ((m = /^\/mu\/series\/(\d+)$/.exec(p))) {
      calls.push(`mangaupdates ${m[1]}`);
      const r = mangaupdates.get(Number(m[1]));
      return r ? json(res, 200, r) : json(res, 404, { reason: 'not found' });
    }
    if (p === '/mu/authors/search' || p === '/mu/publishers/search') {
      const q = String((JSON.parse(body || '{}') as { search?: string }).search ?? '').toLowerCase();
      calls.push(`mangaupdates ${p.includes('authors') ? 'author' : 'publisher'} search ${q}`);
      const pool = p.includes('authors') ? authors : publishers;
      const results = [...pool.values()].filter((x) => x.name.toLowerCase() === q).map((record) => ({ record, hit_name: record.name }));
      return json(res, 200, { results });
    }
    if ((m = /^\/mu\/authors\/(\d+)(\/series)?$/.exec(p))) {
      calls.push(`mangaupdates author ${m[1]}${m[2] ?? ''}`);
      const a = authors.get(Number(m[1]));
      if (!a) return json(res, 404, {});
      return json(res, 200, m[2] ? { series_list: a.series_list ?? [] } : a);
    }
    if ((m = /^\/mu\/publishers\/(\d+)$/.exec(p))) {
      calls.push(`mangaupdates publisher ${m[1]}`);
      const x = publishers.get(Number(m[1]));
      return x ? json(res, 200, x) : json(res, 404, {});
    }
    if ((m = /^\/md\/manga\/([\w-]+)$/.exec(p))) {
      calls.push(`mangadex ${m[1]}`);
      return json(res, 404, { result: 'error' });
    }
    json(res, 404, {});
  });
  const img = (name: string) => `${s.url}/img/${name}`;
  // Tower of Tests (AniList 1003, MangaUpdates 50003)
  anilist.set(1003, {
    id: 1003,
    idMal: null,
    title: { english: 'Tower of Tests', romaji: 'Shiken no Tou', native: null },
    synonyms: [],
    description: 'A test<br>with a break',
    genres: ['Action'],
    status: 'RELEASING',
    countryOfOrigin: 'KR',
    isAdult: false,
    averageScore: 80,
    popularity: 1000,
    favourites: 10,
    coverImage: { extraLarge: img('poster3.png'), color: '#123456' },
    bannerImage: img('banner3.png'),
    startDate: { year: 2024, month: 1, day: 2 },
    tags: [
      { name: 'Dungeon', rank: 90 },
      { name: 'Nudity', rank: 50, isAdult: true },
    ],
    characters: { edges: [{ role: 'MAIN', node: { name: { full: 'Jin' }, image: { large: img('jin.png') } } }] },
    staff: {
      edges: [
        {
          role: 'Story',
          node: { id: 501, name: { full: 'Writer A', native: '작가' }, image: { large: img('writer.png') }, siteUrl: 'https://anilist.co/staff/501' },
        },
        { role: 'Translator (English)', node: { id: 502, name: { full: 'Trans Lator' }, image: { large: null } } },
        { role: 'Story (chs 93-201)', node: { id: 504, name: { full: 'Hyeon-Gun', alternative: ['h-goon'] } } },
      ],
    },
    relations: {
      edges: [
        { relationType: 'SEQUEL', node: { id: 1002, title: { english: 'Next' }, type: 'MANGA', format: 'MANGA' } },
        { relationType: 'SIDE_STORY', node: { id: 1099, title: { english: 'Spicy' }, type: 'MANGA', isAdult: true } },
        { relationType: 'PREQUEL', node: { id: 1001, title: { english: 'Night Garden' }, type: 'MANGA' } },
      ],
    },
    externalLinks: [{ site: 'Official', url: 'https://example.com/tower', type: 'INFO' }],
    siteUrl: 'https://anilist.co/manga/1003',
  });
  // Paged Saga: found by its MyAnimeList id
  anilist.set(1002, {
    id: 1002,
    idMal: 2002,
    title: { english: 'Paged Saga', romaji: 'Paged Saga' },
    synonyms: ['Paged Story'],
    description: 'Pages',
    genres: ['Action'],
    status: 'RELEASING',
    countryOfOrigin: 'KR',
    isAdult: false,
    coverImage: { extraLarge: img('poster2.png') },
    startDate: { year: 2020, month: 5 },
    tags: [{ name: 'Dungeon', rank: 70 }],
    characters: { edges: [] },
    staff: { edges: [{ role: 'Story & Art', node: { id: 501, name: { full: 'Writer A' } } }] },
    relations: { edges: [] },
    externalLinks: [],
  });
  anilist.set(1001, {
    id: 1001,
    idMal: 2001,
    title: { english: 'Night Garden' },
    synonyms: [],
    description: 'Adults only',
    genres: ['Romance'],
    status: 'RELEASING',
    countryOfOrigin: 'KR',
    isAdult: true,
    coverImage: {},
    tags: [],
    characters: { edges: [] },
    staff: { edges: [{ role: 'Original Story', node: { id: 501, name: { full: 'Writer A' } } }] },
    relations: { edges: [] },
    externalLinks: [],
  });
  mangaupdates.set(50003, {
    series_id: 50003,
    title: 'Tower of Tests',
    associated: [{ title: 'Shiken no Tou' }],
    description: 'A test',
    type: 'Manhwa',
    year: '2024',
    status: '120 Chapters (Ongoing)',
    completed: false,
    latest_chapter: 120,
    bayesian_rating: 7.5,
    rating_votes: 10,
    genres: [{ genre: 'Action' }, { genre: 'Fantasy' }],
    categories: [{ category: 'Tower', votes: 5 }],
    authors: [
      { name: 'Writer-A', author_id: 7001, type: 'Author' },
      { name: 'Artist B (Studio X)', author_id: 7002, type: 'Artist' },
      { name: 'H-goon', author_id: 7003, type: 'Author' },
    ],
    publishers: [{ publisher_name: 'Big Webtoon', publisher_id: 9001, type: 'Original' }],
    related_series: [],
    url: 'https://www.mangaupdates.com/series/tower',
  });
  // Only on MangaUpdates: for a folder without manhua.json
  mangaupdates.set(60001, {
    series_id: 60001,
    title: 'Lone Folder',
    associated: [],
    description: 'Found by its title',
    type: 'Manhua',
    year: '2023',
    status: 'Ongoing',
    genres: [{ genre: 'Drama' }],
    categories: [],
    authors: [],
    publishers: [],
    related_series: [],
    url: 'https://www.mangaupdates.com/series/lone',
    image: { url: { original: img('lone.png') } },
  });
  // Writer A: on AniList (picture, works) and MangaUpdates; Artist B only on MangaUpdates; one publisher
  staff.set(501, {
    id: 501,
    siteUrl: 'https://anilist.co/staff/501',
    name: { full: 'Writer A', native: '작가', alternative: ['Writer-A'] },
    image: { large: img('writer.png') },
    description: 'Writes **towers**.',
    primaryOccupations: ['Writer'],
    dateOfBirth: { year: 1985, month: 3, day: 4 },
    dateOfDeath: {},
    yearsActive: [2012],
    homeTown: 'Seoul',
    staffMedia: {
      pageInfo: { hasNextPage: false },
      edges: [
        { staffRole: 'Story', node: { id: 1003, title: { english: 'Tower of Tests' }, format: 'MANGA', startDate: { year: 2024, month: 1 } } },
        {
          staffRole: 'Story',
          node: {
            id: 1500,
            title: { romaji: 'First Steps' },
            format: 'MANGA',
            countryOfOrigin: 'KR',
            startDate: { year: 2012, month: 7 },
            coverImage: { large: img('first.png') },
          },
        },
        { staffRole: 'Story', node: { id: 1501, title: { english: 'Naughty' }, format: 'MANGA', isAdult: true, startDate: { year: 2015 } } },
      ],
    },
  });
  authors.set(7002, {
    id: 7002,
    name: 'Artist B (Studio X)',
    associated: [{ name: 'B Artist' }],
    image: { url: { original: img('artistb.png') } },
    birthplace: 'Busan',
    url: 'https://www.mangaupdates.com/author/b',
    series_list: [
      { series_id: 50003, title: 'Tower of Tests', year: 2024 },
      { series_id: 80001, title: 'Old Sketches', year: 2010, genres: ['Drama'] },
    ],
  });
  publishers.set(9001, {
    publisher_id: 9001,
    name: 'Big Webtoon',
    type: 'Korean',
    info: 'A *big* one',
    url: 'https://www.mangaupdates.com/publisher/big',
    stats: { total_series: 3196 },
  });
  return {
    url: s.url,
    urls: { anilist: `${s.url}/anilist`, mangaupdates: `${s.url}/mu`, mangadex: `${s.url}/md` },
    calls,
    anilist,
    mangaupdates,
    close: s.close,
  };
}

export const SCRAPER_KEY = 'k'.repeat(32);

export type FakeScraper = {
  url: string;
  calls: string[];
  /** ManhuaScraper's series by id (what GET /api/series/{id} answers). */
  series: Map<number, AniMedia>;
  added: { indexer: string; indexer_id: string; monitor: string }[];
  /** The metadata sites it uses, the main one first (GET /api/indexer). */
  indexers: { key: string; name: string }[];
  /** What each site's search knows (GET /api/indexer/search answers the ones whose titles hold the words). */
  catalogue: Record<string, AniMedia[]>;
  /** Sites whose search fails. */
  down: Set<string>;
  /** What /api/calendar answers instead of its usual three entries. */
  calendar?: { entries: AniMedia[]; watch: AniMedia[] };
  /** How long /api/calendar takes (ms). */
  delayMs?: number;
  close: () => Promise<void>;
};

/** A tiny PNG, for pictures a fake sends. */
export const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** A MangaDex cover, which ManhuaScraper hands out as a path of its own (the site blocks other pages). */
export const DEX_COVER = 'https://uploads.mangadex.org/covers/aaaa/lone.jpg';

/**
 * The few ManhuaScraper endpoints ManhuaReader may use: status, its metadata sites and their search, add a
 * series, a series, the calendar.
 */
export async function fakeScraper(): Promise<FakeScraper> {
  const calls: string[] = [];
  const series = new Map<number, AniMedia>();
  const added: FakeScraper['added'] = [];
  const indexers = [
    { key: 'mangaupdates', name: 'MangaUpdates' },
    { key: 'mangadex', name: 'MangaDex' },
    { key: 'pornhwadb', name: 'PornhwaDB' },
  ];
  const down = new Set<string>();
  const catalogue: FakeScraper['catalogue'] = {
    mangaupdates: [
      {
        indexer_id: '60001',
        title: 'Lone Folder',
        alt_titles: ['Solitary Directory'],
        year: '2020',
        type: 'Manhwa',
        cover_url: 'https://cdn.mangaupdates.com/image/i60001.jpg',
      },
      { indexer_id: '60002', title: 'Lone Folder', alt_titles: [], year: '2020', type: 'Novel' },
      { indexer_id: '50003', title: 'Tower of Tests', alt_titles: [], year: '2024', type: 'Manhua', library_id: 3 },
      { indexer_id: '70001', title: 'Queued Tower', alt_titles: [], year: '2025', type: 'Manhua', library_id: 500 },
    ],
    mangadex: [
      {
        indexer_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        title: 'Solitary Directory',
        alt_titles: ['Lone Folder'],
        year: '2021',
        type: null,
        latest_chapter: 88,
        description: 'A folder, alone.',
        cover_url: `/api/indexer/image?indexer=mangadex&url=${encodeURIComponent(DEX_COVER)}`,
      },
      {
        indexer_id: 'aaaaaaaa-0000-4000-8000-000000000002',
        title: 'Lone Wolf, Only on Dex',
        alt_titles: [],
        year: '2019',
        type: 'Manga',
        cover_url: `/api/indexer/image?indexer=mangadex&url=${encodeURIComponent(DEX_COVER)}`,
      },
    ],
    pornhwadb: [{ indexer_id: 'lone-night', title: 'Lone Night', alt_titles: [], year: '2024', type: 'Manhwa', adult: true }],
  };
  series.set(3, {
    id: 3,
    title: 'Tower of Tests',
    monitored: true,
    missing_count: 2,
    queued_count: 1,
    retrying_count: 0,
    locked_count: 0,
    latest_chapter: 5,
    chapters: [{ state: 'downloading' }, { state: 'downloaded' }],
    forecast: {
      status: 'estimated',
      next_chapter: 6,
      next_at: '2026-12-10T00:00:00+00:00',
      next_kind: 'estimate',
      rhythm: 'weekly',
      overdue_days: null,
      last_release_at: null,
    },
  });
  let me: FakeScraper;
  const s = await listen(async (req, res, body) => {
    const url = new URL(req.url ?? '/', 'http://x');
    calls.push(`${req.method} ${url.pathname}${url.search}`);
    if (req.headers['x-api-key'] !== SCRAPER_KEY) return json(res, 401, { detail: 'Log in first' });
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if (p === '/api/status') return json(res, 200, { version: '4.0.0' });
    if (p === '/api/indexer') return json(res, 200, { ...indexers[0], url: 'https://example.test', all: indexers, optional: [] });
    if (p === '/api/indexer/search') {
      const key = url.searchParams.get('indexer') ?? indexers[0].key;
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      if (!catalogue[key]) return json(res, 400, { detail: `Unknown indexer: ${key}` });
      if (down.has(key)) return json(res, 502, { detail: `${key} did not answer` });
      const hits = catalogue[key].filter((x) => [x.title, ...(x.alt_titles ?? [])].some((t: string) => t.toLowerCase().includes(q)));
      return json(
        res,
        200,
        hits.map((x) => ({
          indexer: key,
          url: `https://example.test/${key}/${x.indexer_id}`,
          cover_url: null,
          description: null,
          latest_chapter: null,
          adult: false,
          library_id: null,
          ...x,
        })),
      );
    }
    if (p === '/api/indexer/image') {
      if (url.searchParams.get('indexer') !== 'mangadex' || url.searchParams.get('url') !== DEX_COVER)
        return json(res, 400, { detail: 'Not an image host of this indexer' });
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(DOT_PNG);
    }
    if (p === '/api/calendar') {
      if (me.delayMs) await new Promise((ok) => setTimeout(ok, me.delayMs));
      if (me.calendar) return json(res, 200, { start: url.searchParams.get('start'), end: url.searchParams.get('end'), ...me.calendar });
      const e = (series_id: number, title: string) => ({
        series_id,
        title,
        monitored: true,
        status: 'on_time',
        kind: 'estimated',
        at: '2026-12-10T00:00:00+00:00',
        numbers: [6],
      });
      return json(res, 200, {
        start: url.searchParams.get('start'),
        end: url.searchParams.get('end'),
        now: '2026-12-06T12:00:00+00:00',
        entries: [e(3, 'Tower of Tests'), e(1, 'Night Garden'), e(500, 'Not Downloaded Yet')],
        watch: [{ series_id: 3, title: 'Tower of Tests', status: 'delayed', overdue_days: 3 }],
        counts: { on_time: 3 },
      });
    }
    if (p === '/api/series' && req.method === 'POST') {
      const b = JSON.parse(body || '{}');
      added.push(b);
      const existing = [...series.values()].find((x) => x.indexer_id === b.indexer_id);
      if (existing) return json(res, 201, { id: existing.id });
      const id = 100 + added.length;
      series.set(id, { id, title: `Added ${b.indexer_id}`, indexer_id: b.indexer_id, monitored: true, missing_count: 0, chapters: [], forecast: null });
      return json(res, 201, { id });
    }
    if ((m = /^\/api\/series\/(\d+)$/.exec(p))) {
      const x = series.get(Number(m[1]));
      return x ? json(res, 200, x) : json(res, 404, { detail: 'Series not found' });
    }
    json(res, 404, { detail: 'Not Found' });
  });
  me = { url: s.url, calls, series, added, indexers, catalogue, down, close: s.close };
  return me;
}
