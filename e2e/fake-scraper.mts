/**
 * The few ManhuaScraper endpoints ManhuaReader may use (status, its metadata sites and their search, add a
 * series, a series, the calendar),
 * on :8787 for the end-to-end tests. ManhuaReader reads its library itself; this only stands in for
 * the optional extras.
 */
import { createServer } from 'node:http';

export const KEY = 'e2e-scraper-key-0123456789abcdef';
const added: number[] = [];

/** The metadata sites it uses, and what their search knows (the same series on two of them, one only on MangaDex, an 18+ one). */
const SITES = [
  { key: 'mangaupdates', name: 'MangaUpdates' },
  { key: 'mangadex', name: 'MangaDex' },
  { key: 'pornhwadb', name: 'PornhwaDB' },
];
const DEX = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const DEX_COVER = `/api/indexer/image?indexer=mangadex&url=${encodeURIComponent('https://uploads.mangadex.org/covers/aaaa/b.jpg')}`;
type Entry = {
  indexer_id: string;
  title: string;
  alt_titles: string[];
  year?: string;
  type?: string;
  latest_chapter?: number;
  adult?: boolean;
  cover_url?: string;
};
const CATALOGUE: Record<string, Entry[]> = {
  mangaupdates: [
    { indexer_id: '81001', title: 'Harbor of Lanterns', alt_titles: ['Lantern Harbor'], year: '2022', type: 'Manhua', latest_chapter: 142 },
    { indexer_id: '81002', title: 'Harbor of Lanterns', alt_titles: [], year: '2021', type: 'Novel' },
  ],
  mangadex: [
    { indexer_id: DEX(1), title: 'Lantern Harbor', alt_titles: ['Harbor of Lanterns'], year: '2022', cover_url: DEX_COVER },
    { indexer_id: DEX(2), title: 'Harbor Cats', alt_titles: [], year: '2024', type: 'Manga', latest_chapter: 12, cover_url: DEX_COVER },
  ],
  pornhwadb: [{ indexer_id: 'harbor-nights', title: 'Harbor Nights', alt_titles: [], year: '2025', type: 'Manhwa', adult: true, latest_chapter: 30 }],
};
const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/api/health') return json(200, { status: 'ok' });
  if (req.headers['x-api-key'] !== KEY) return json(401, { detail: 'Log in first' });
  if (url.pathname === '/api/status') return json(200, { version: '4.0.0' });
  if (url.pathname === '/api/indexer') return json(200, { ...SITES[0], url: 'https://example.test', all: SITES, optional: [] });
  if (url.pathname === '/api/indexer/search') {
    const key = url.searchParams.get('indexer') ?? SITES[0].key;
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    return json(
      200,
      (CATALOGUE[key] ?? [])
        .filter((x) => [x.title, ...x.alt_titles].some((t) => t.toLowerCase().includes(q)))
        .map((x) => ({ indexer: key, url: null, cover_url: null, description: null, latest_chapter: null, adult: false, library_id: null, type: null, ...x })),
    );
  }
  if (url.pathname === '/api/indexer/image') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(DOT_PNG);
  }
  if (url.pathname === '/api/calendar')
    return json(200, {
      start: url.searchParams.get('start'),
      end: url.searchParams.get('end'),
      now: new Date().toISOString(),
      entries: [
        // Tower of Tests (ManhuaScraper's series 1): chapter 4 expected in two days
        {
          series_id: 1,
          title: 'Tower of Tests',
          monitored: true,
          status: 'on_schedule',
          kind: 'estimate',
          at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          numbers: [4],
          confidence: 'high',
        },
        // a series this ManhuaReader doesn't have
        {
          series_id: 99,
          title: 'Not Here Yet',
          monitored: true,
          status: 'on_schedule',
          kind: 'known',
          at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
          numbers: [1],
          confidence: 'high',
        },
      ],
      watch: [
        { series_id: 2, title: 'Paged Saga', status: 'hiatus', overdue_days: null, last_release_at: new Date(Date.now() - 90 * 86_400_000).toISOString() },
      ],
      counts: {},
    });
  if (url.pathname === '/api/series' && req.method === 'POST') {
    added.push(100 + added.length);
    return json(201, { id: added[added.length - 1] });
  }
  const m = /^\/api\/series\/(\d+)$/.exec(url.pathname);
  if (m && Number(m[1]) === 1) {
    return json(200, {
      id: 1,
      title: 'Tower of Tests',
      monitored: true,
      missing_count: 1,
      queued_count: 0,
      retrying_count: 0,
      locked_count: 0,
      latest_chapter: 4,
      chapters: [],
      forecast: {
        status: 'on_time',
        next_chapter: 4,
        next_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        next_kind: 'estimate',
        rhythm: 'weekly',
        overdue_days: null,
        last_release_at: null,
      },
    });
  }
  json(404, { detail: 'Not Found' });
}).listen(Number(process.env.MANHUASCRAPER_PORT ?? 8787), '127.0.0.1');

/**
 * A stand-in Chaptarr on :8789 (1.18.0), for asking for books: its lookup, and adding a book the way
 * chaptarr.ts does it (author with catalogue, a row per format, monitor, search). ManhuaReader starts
 * without it; the test that asks for a book connects it in Settings and takes it away again.
 */
export const CHAPTARR_KEY = 'e2e-chaptarr-key';
type BookRow = { id: number; authorId: number; title: string; mediaType: string; foreignBookId: string; foreignEditionId: string; monitored: boolean };
const authors: { id: number; authorName?: string; foreignAuthorId?: string }[] = [];
const rows: BookRow[] = [];

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : undefined;
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const p = url.pathname;
  if (p === '/health') return json(200, { status: 'ok' });
  if (req.headers['x-api-key'] !== CHAPTARR_KEY) return json(401, {});
  if (p === '/api/v1/system/status') return json(200, { appName: 'Chaptarr', version: '0.9.1000.0' });
  if (p === '/api/v1/rootfolder')
    return json(200, [
      { id: 1, path: '/books' },
      { id: 2, path: '/audiobooks' },
    ]);
  if (p === '/api/v1/qualityprofile')
    return json(200, [
      { id: 4, name: 'E-Book', profileType: 'ebook' },
      { id: 5, name: 'Audio', profileType: 'audiobook' },
    ]);
  if (p === '/api/v1/metadataprofile')
    return json(200, [
      { id: 8, name: 'Ebook Default', profileType: 2 },
      { id: 9, name: 'Audiobook Default', profileType: 1 },
    ]);
  if (p === '/api/v1/calendar' || p === '/api/v1/bookfile') return json(200, []);
  if (p === '/api/v1/author' && req.method === 'GET') return json(200, authors);
  if (p === '/api/v1/book/lookup') {
    const term = (url.searchParams.get('term') ?? '').toLowerCase();
    const all = [
      {
        title: 'The Glass Orchard',
        foreignBookId: 'hc:501',
        releaseDate: '2024-05-02T00:00:00Z',
        overview: 'An orchard, in glass.',
        author: { authorName: 'Mira Vale', foreignAuthorId: 'hc:50' },
      },
      { title: 'The Glass Orchard: Study Guide', foreignBookId: 'hc:502', author: { authorName: 'Someone Else' } },
      { title: 'The Glass Orchard / Orchard Songs', foreignBookId: 'hc:504', author: { authorName: 'Mira Vale', foreignAuthorId: 'hc:50' } },
      { title: 'Orchard Songs', foreignBookId: 'hc:503', releaseDate: '2019-01-01T00:00:00Z', author: { authorName: 'Mira Vale', foreignAuthorId: 'hc:50' } },
    ];
    return json(
      200,
      all.filter((b) => `${b.title} ${b.author.authorName}`.toLowerCase().includes(term)).map((b) => ({ id: 0, ...b })),
    );
  }
  if (p === '/api/v1/book' && req.method === 'POST') {
    let author = authors.find((a) => a.foreignAuthorId === body.author?.foreignAuthorId);
    if (!author) {
      author = { id: authors.length + 1, ...body.author };
      authors.push(author!);
    }
    for (const mediaType of ['ebook', 'audiobook'])
      rows.push({
        id: 100 + rows.length,
        authorId: author!.id,
        title: body.title,
        mediaType,
        foreignBookId: body.foreignBookId,
        foreignEditionId: `${body.foreignBookId}:e`,
        monitored: false,
      });
    return json(201, { id: 0, authorId: author!.id });
  }
  if (p === '/api/v1/book' && req.method === 'GET')
    return json(
      200,
      rows.filter((r) => !url.searchParams.get('authorId') || r.authorId === Number(url.searchParams.get('authorId'))),
    );
  const one = /^\/api\/v1\/author\/(\d+)$/.exec(p);
  if (one && req.method === 'GET') return json(200, authors.find((a) => a.id === Number(one[1])) ?? {});
  if (one && req.method === 'PUT') return json(202, body);
  if (p === '/api/v1/book/monitor' && req.method === 'PUT') {
    for (const r of rows) if (body.bookIds.includes(r.id)) r.monitored = body.monitored;
    return json(202, {});
  }
  if (p === '/api/v1/command' && req.method === 'POST') return json(201, { id: 1, name: body.name });
  json(404, { message: 'Not Found' });
}).listen(Number(process.env.CHAPTARR_PORT ?? 8789), '127.0.0.1');
