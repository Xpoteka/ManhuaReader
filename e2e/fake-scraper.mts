/**
 * The few ManhuaScraper endpoints ManhuaReader may use (status, add a series, a series, the calendar),
 * on :8787 for the end-to-end tests. ManhuaReader reads its library itself; this only stands in for
 * the optional extras.
 */
import { createServer } from 'node:http';

export const KEY = 'e2e-scraper-key-0123456789abcdef';
const added: number[] = [];

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/api/health') return json(200, { status: 'ok' });
  if (req.headers['x-api-key'] !== KEY) return json(401, { detail: 'Log in first' });
  if (url.pathname === '/api/status') return json(200, { version: '4.0.0' });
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
