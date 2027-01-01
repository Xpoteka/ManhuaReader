/** ManhuaScraper, optional (1.0.0): the connection, requests for new series, what is still downloading, the release calendar. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';

import { DEX_COVER, DOT_PNG, fakeMeta, type FakeMeta, fakeScraper, type FakeScraper, SCRAPER_KEY } from './fakemeta.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let meta: FakeMeta;
let scraper: FakeScraper;
let r: Reader;
let admin: string;
let reader: string;
let readerId: number;

before(async () => {
  meta = await fakeMeta();
  scraper = await fakeScraper();
});
after(async () => {
  await r?.close();
  await meta.close();
  await scraper.close();
});
beforeEach(async () => {
  await r?.close();
  scraper.added.length = 0;
  scraper.calls.length = 0;
  r = await readerServer({ metadataUrls: meta.urls, scraperUrl: scraper.url });
  ({ admin, reader, readerId } = await twoUsers(r));
});

describe('the connection', () => {
  test('settings: the key is never shown; test it; apps learn it is there', async () => {
    const s = await r.call('GET', '/api/settings', { token: admin });
    assert.equal(s.body.scraper_url, scraper.url);
    assert.equal(s.body.scraper_api_key_set, true);
    assert.equal(JSON.stringify(s.body).includes(SCRAPER_KEY), false);
    const t = await r.call('POST', '/api/settings/test', { token: admin });
    assert.deepEqual(t.body, { ok: true, app: 'ManhuaScraper', version: '4.0.0' });
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.scraper, true);
    const u = await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: `${scraper.url}/api/`, scraper_api_key: 'wrong' } });
    assert.equal(u.body.scraper_url, scraper.url);
    const bad = await r.call('POST', '/api/settings/test', { token: admin });
    assert.equal(bad.status, 502);
    assert.match(bad.body.detail, /API key/);
    await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: 'http://127.0.0.1:1', scraper_api_key: SCRAPER_KEY } });
    assert.match((await r.call('POST', '/api/settings/test', { token: admin })).body.detail, /Can't reach/);
  });

  test('reading never needs it', async () => {
    await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: 'http://127.0.0.1:1' } });
    assert.equal((await r.call('GET', '/api/library', { token: reader })).status, 200);
    assert.equal((await r.call('GET', '/api/chapters/30', { token: reader })).status, 200);
    const s = await r.call('GET', '/api/series/3/scraper', { token: reader });
    assert.deepEqual([s.body.connected, s.body.series], [true, null]);
    const bare = await readerServer({});
    const t = (await twoUsers(bare)).reader;
    assert.equal((await bare.call('GET', '/api/me', { token: t })).body.scraper, false);
    assert.deepEqual((await bare.call('GET', '/api/series/3/scraper', { token: t })).body, { connected: false, series: null });
    assert.deepEqual((await bare.call('GET', '/api/calendar', { token: t })).body, { connected: false, entries: [], watch: [] });
    assert.equal((await bare.call('POST', '/api/requests', { token: t, body: { indexer_id: '60001', title: 'X' } })).status, 503);
    await bare.close();
  });

  test('a series page can show what is still downloading and the next release', async () => {
    const s = await r.call('GET', '/api/series/3/scraper', { token: reader });
    assert.equal(s.body.series.missing, 2);
    assert.equal(s.body.series.queued, 1);
    assert.equal(s.body.series.downloading, 1);
    assert.equal(s.body.series.forecast.next_chapter, 6);
    assert.ok(scraper.calls.includes('GET /api/series/3'));
  });

  test('the calendar links to series here and leaves 18+ out for those who hide it', async () => {
    const c = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader });
    assert.equal(c.body.connected, true);
    assert.deepEqual(
      c.body.entries.map((e: { title: string; series_id: number | null }) => [e.title, e.series_id]),
      [['Tower of Tests', 3]],
    );
    assert.equal(c.body.entries[0].scraper_series_id, 3);
    assert.equal(c.body.watch.length, 1);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    const all = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: admin });
    assert.deepEqual(
      all.body.entries.map((e: { series_id: number | null }) => e.series_id),
      [3, 1, null],
    );
    assert.equal((await r.call('GET', '/api/calendar?start=soon', { token: admin })).status, 400);
    // only my library
    const none = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31&scope=mine', { token: admin });
    assert.deepEqual(none.body.entries, []);
    await r.call('PUT', '/api/shelf/3', { token: admin });
    const mine = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31&scope=mine', { token: admin });
    assert.deepEqual(
      mine.body.entries.map((e: { series_id: number | null }) => e.series_id),
      [3],
    );
    assert.equal(mine.body.watch.length, 1);
    assert.equal((await r.call('GET', '/api/calendar?scope=friends', { token: admin })).status, 400);
  });

  test('the calendar caches ManhuaScraper answers (coalesced, SWR, fresh=1, warm, forget, 304)', async () => {
    const calCalls = () => scraper.calls.filter((c) => c.startsWith('GET /api/calendar')).length;
    assert.equal(calCalls(), 0);

    // Concurrent requests coalesce into a single ManhuaScraper fetch
    const [a, b] = await Promise.all([
      r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader }),
      r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: admin }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(calCalls(), 1);

    // Subsequent request within fresh window answers from cache without hitting ManhuaScraper
    const c = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader });
    assert.equal(c.status, 200);
    assert.equal(calCalls(), 1);

    // ETag revalidation returns 304 when unchanged
    const etag = c.headers.get('etag');
    assert.ok(etag);
    const notMod = await fetch(`${r.url}/api/calendar?start=2026-12-01&end=2026-12-31`, {
      headers: { Authorization: `Bearer ${reader}`, 'If-None-Match': etag! },
    });
    assert.equal(notMod.status, 304);
    assert.equal(calCalls(), 1);

    // fresh=1 bypasses the cache
    const fresh = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31&fresh=1', { token: reader });
    assert.equal(fresh.status, 200);
    assert.equal(calCalls(), 2);

    // Stale-while-revalidate: past fresh window (still inside stale window) returns immediately and refreshes behind it
    r.app.scraper.calendarFreshMs = 0;
    const swr = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader });
    assert.equal(swr.status, 200);
    await new Promise((ok) => setTimeout(ok, 40));
    assert.equal(calCalls(), 3);

    // forget() clears the cache; warmCalendar() pre-warms the standard window
    r.app.scraper.calendarFreshMs = 120_000;
    r.app.scraper.forget();
    const now = Date.UTC(2026, 11, 18);
    await r.app.scraper.warmCalendar(now);
    assert.equal(calCalls(), 4);
    const warmed = await r.call('GET', '/api/calendar?start=2026-12-16&end=2027-01-23', { token: reader });
    assert.equal(warmed.status, 200);
    assert.equal(calCalls(), 4);
  });

  test('the calendar fails soft when scraper.calendar() returns null or non-object (1.52.2)', async () => {
    const orig = r.app.scraper.calendar.bind(r.app.scraper);
    try {
      r.app.scraper.calendar = async () => null;
      const full = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader });
      assert.equal(full.status, 200);
      assert.equal(full.body.connected, true);
      assert.equal(full.body.start, '2026-12-01');
      assert.equal(full.body.end, '2026-12-31');
      assert.equal(typeof full.body.now, 'string');
      assert.deepEqual(full.body.entries, []);
      assert.deepEqual(full.body.watch, []);

      const slim = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31&slim=1&until=2026-12-15', { token: reader });
      assert.equal(slim.status, 200);
      assert.equal(slim.body.connected, true);
      assert.deepEqual(slim.body.entries, []);
      assert.deepEqual(slim.body.watch, []);
      assert.equal(slim.body.more, false);

      r.app.scraper.calendar = async () => [];
      const arr = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31', { token: reader });
      assert.equal(arr.status, 200);
      assert.deepEqual(arr.body.entries, []);
      assert.deepEqual(arr.body.watch, []);
    } finally {
      r.app.scraper.calendar = orig;
    }

    // Real HTTP 200 with empty body (causes Scraper.json() to return null)
    const empty = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end();
    });
    await new Promise<void>((ok) => empty.listen(0, '127.0.0.1', ok));
    try {
      const { port } = empty.address() as AddressInfo;
      await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: `http://127.0.0.1:${port}`, scraper_api_key: SCRAPER_KEY } });
      const res = await r.call('GET', '/api/calendar?start=2026-12-01&end=2026-12-31&slim=1', { token: reader });
      assert.equal(res.status, 200);
      assert.equal(res.body.connected, true);
      assert.deepEqual(res.body.entries, []);
      assert.deepEqual(res.body.watch, []);
      assert.equal(res.body.more, false);
    } finally {
      await new Promise<void>((ok) => empty.close(() => ok()));
    }
  });
});

describe('requests', () => {
  test('a reader finds a series, asks for it, an admin says yes and ManhuaScraper adds it', async () => {
    const found = await r.call('GET', '/api/discover?q=lone', { token: reader });
    assert.equal(found.status, 200);
    assert.deepEqual(
      found.body.map((x: { indexer_id: string }) => x.indexer_id),
      ['60001'],
    );
    assert.equal(found.body[0].request, null);
    const made = await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '60001', title: 'Lone Folder', note: 'please' } });
    assert.equal(made.status, 201);
    assert.equal(made.body.status, 'pending');
    assert.equal(made.body.requested_by, 'alice');
    assert.equal(scraper.added.length, 0);
    assert.equal((await r.call('POST', '/api/requests', { token: admin, body: { indexer_id: '60001', title: 'Lone Folder' } })).status, 409);
    assert.equal((await r.call('GET', '/api/discover?q=lone', { token: admin })).body[0].request.status, 'pending');
    assert.equal((await r.call('PUT', `/api/requests/${made.body.id}`, { token: reader, body: { status: 'approved' } })).status, 403);
    const yes = await r.call('PUT', `/api/requests/${made.body.id}`, { token: admin, body: { status: 'approved' } });
    assert.equal(yes.body.status, 'approved');
    assert.deepEqual(scraper.added, [{ indexer: 'mangaupdates', indexer_id: '60001', monitor: 'all' }]);
    const mine = (await r.call('GET', '/api/requests', { token: reader })).body;
    assert.equal(mine.connected, true);
    assert.deepEqual(
      mine.requests.map((x: { title: string; mine: boolean }) => [x.title, x.mine]),
      [['Lone Folder', true]],
    );
    assert.equal((await r.call('DELETE', `/api/requests/${made.body.id}`, { token: reader })).status, 400); // added already
  });

  test("an admin's own request goes straight through; readers only see their own", async () => {
    const own = await r.call('POST', '/api/requests', { token: admin, body: { indexer_id: '777', title: 'Admin Pick' } });
    assert.equal(own.body.status, 'approved');
    assert.equal(scraper.added.length, 1);
    await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '888', title: 'Reader Pick' } });
    assert.deepEqual(
      (await r.call('GET', '/api/requests', { token: reader })).body.requests.map((x: { title: string }) => x.title),
      ['Reader Pick'],
    );
    assert.equal((await r.call('GET', '/api/requests', { token: admin })).body.requests.length, 2);
  });

  test('no, ask again, take it back; 18+ only for accounts that may', async () => {
    const made = (await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '999', title: 'Maybe' } })).body;
    const no = await r.call('PUT', `/api/requests/${made.id}`, { token: admin, body: { status: 'denied', note: 'Not on any site' } });
    assert.deepEqual([no.body.status, no.body.note], ['denied', 'Not on any site']);
    const again = await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '999', title: 'Maybe' } });
    assert.equal(again.body.status, 'pending');
    assert.equal((await r.call('DELETE', `/api/requests/${again.body.id}`, { token: reader })).status, 200);
    assert.deepEqual((await r.call('GET', '/api/requests', { token: reader })).body.requests, []);
    assert.equal((await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '1000', title: 'Spicy', adult: true } })).status, 403);
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { allow_adult: true } });
    assert.equal((await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '1000', title: 'Spicy', adult: true } })).status, 201);
    assert.equal((await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '../x', title: 'Bad' } })).status, 400);
  });

  test('a request is available once its series is in the library', async () => {
    await r.app.metadata.run(); // Tower of Tests is MangaUpdates 50003
    const made = await r.call('POST', '/api/requests', { token: reader, body: { indexer_id: '50003', title: 'Tower of Tests' } });
    assert.deepEqual([made.body.status, made.body.series_id], ['available', 3]);
    assert.equal((await r.call('GET', '/api/discover?q=tower', { token: reader })).body[0].series_id, 3);
  });
});

describe('asking across the sites ManhuaScraper uses (1.18.0)', () => {
  const DEX_1 = 'aaaaaaaa-0000-4000-8000-000000000001';
  const DEX_2 = 'aaaaaaaa-0000-4000-8000-000000000002';
  type Row = { indexer: string; indexer_id: string; title: string; source: string; also: string[]; [k: string]: any };
  const find = async (q: string, token: string) => await r.call('GET', `/api/discover?q=${encodeURIComponent(q)}&sources=all`, { token });

  afterEach(() => {
    scraper.down.clear();
  });

  test('one list from every site: the same series once, a novel apart, 18+ only for those who see it', async () => {
    const found = await find('lone', reader);
    assert.equal(found.status, 200);
    assert.deepEqual(
      (found.body.results as Row[]).map((x) => [x.indexer, x.indexer_id, x.title, x.source, x.also]),
      [
        ['mangaupdates', '60001', 'Lone Folder', 'MangaUpdates', ['MangaDex']],
        ['mangaupdates', '60002', 'Lone Folder', 'MangaUpdates', []],
        ['mangadex', DEX_2, 'Lone Wolf, Only on Dex', 'MangaDex', []],
      ],
    );
    assert.deepEqual(found.body.sources, [
      { key: 'mangaupdates', name: 'MangaUpdates', ok: true, found: 2 },
      { key: 'mangadex', name: 'MangaDex', ok: true, found: 2 },
      { key: 'pornhwadb', name: 'PornhwaDB', ok: true, found: 0 },
    ]);
    assert.equal(found.body.own, false);
    // what the first site doesn't say, the second fills in
    const first = found.body.results[0];
    assert.deepEqual([first.cover, first.latest_chapter, first.description], ['https://cdn.mangaupdates.com/image/i60001.jpg', 88, 'A folder, alone.']);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    const all = (await find('lone', admin)).body;
    assert.deepEqual(
      (all.results as Row[]).filter((x) => x.adult).map((x) => [x.indexer, x.indexer_id, x.source]),
      [['pornhwadb', 'lone-night', 'PornhwaDB']],
    );
    assert.equal(all.sources[2].found, 1);
    // the page learns where it looks before a search
    assert.deepEqual(
      (await r.call('GET', '/api/requests', { token: reader })).body.sources.map((x: { name: string }) => x.name),
      ['MangaUpdates', 'MangaDex', 'PornhwaDB'],
    );
  });

  test('a series of another site is asked for on that site, and its picture comes through this server', async () => {
    const hit = ((await find('wolf', reader)).body.results as Row[])[0];
    const unsigned = `/api/discover/cover?indexer=mangadex&url=${encodeURIComponent(DEX_COVER)}`;
    assert.match(hit.cover, new RegExp(`^${unsigned.replace(/[?.*+()[\]\\]/g, '\\$&')}&sig=[\\w-]{22}$`));
    // 1.34.0: only addresses this server handed out (signed), or of the known cover sites, go to ManhuaScraper
    const sig = new URLSearchParams(hit.cover.split('?')[1]).get('sig');
    const elsewhere = encodeURIComponent('https://elsewhere.test/x.jpg');
    assert.equal((await fetch(`${r.url}/api/discover/cover?indexer=mangadex&url=${elsewhere}&sig=${sig}&token=${reader}`)).status, 404);
    assert.equal((await fetch(`${r.url}/api/discover/cover?indexer=mangadex&url=${elsewhere}&sig=forged&token=${reader}`)).status, 404);
    const old = await fetch(`${r.url}${unsigned}&token=${reader}`); // asks kept from before: a MangaDex picture
    assert.equal(old.status, 200);
    await old.arrayBuffer();
    const pic = await fetch(`${r.url}${hit.cover}&token=${reader}`);
    assert.deepEqual([pic.status, pic.headers.get('content-type')], [200, 'image/png']);
    assert.equal((await pic.arrayBuffer()).byteLength, DOT_PNG.length);
    assert.equal((await fetch(`${r.url}${hit.cover}`)).status, 401);
    assert.equal(
      (await fetch(`${r.url}/api/discover/cover?indexer=mangadex&url=${encodeURIComponent('https://elsewhere.test/x.jpg')}&token=${reader}`)).status,
      404,
    );
    assert.equal((await fetch(`${r.url}/api/discover/cover?indexer=mangadex&url=${encodeURIComponent('http://127.0.0.1/x.jpg')}&token=${reader}`)).status, 404);

    const made = await r.call('POST', '/api/requests', {
      token: reader,
      body: { indexer: hit.indexer, indexer_id: hit.indexer_id, title: hit.title, cover: hit.cover, year: hit.year, type: hit.type },
    });
    assert.deepEqual([made.status, made.body.status, made.body.indexer], [201, 'pending', 'mangadex']);
    assert.equal(((await find('wolf', admin)).body.results as Row[])[0].request.status, 'pending');
    await r.call('PUT', `/api/requests/${made.body.id}`, { token: admin, body: { status: 'approved' } });
    assert.deepEqual(scraper.added, [{ indexer: 'mangadex', indexer_id: DEX_2, monitor: 'all' }]);
    // 18+ sites too, for an account that may; names that are no site's are refused
    const spicy = await r.call('POST', '/api/requests', {
      token: admin,
      body: { indexer: 'pornhwadb', indexer_id: 'lone-night', title: 'Lone Night', adult: true },
    });
    assert.equal(spicy.body.status, 'approved');
    assert.deepEqual(scraper.added[1], { indexer: 'pornhwadb', indexer_id: 'lone-night', monitor: 'all' });
    for (const indexer of ['Manga Dex', 'chaptarr-video', '../x', ''])
      assert.equal((await r.call('POST', '/api/requests', { token: reader, body: { indexer, indexer_id: '1', title: 'Bad' } })).status, 400, indexer);
  });

  test('an ask under one site shows on the row of the other; what ManhuaScraper has is not asked for twice', async () => {
    // asked under its MangaDex id (an older search, or the other site was away): the merged row knows
    await r.call('POST', '/api/requests', { token: reader, body: { indexer: 'mangadex', indexer_id: DEX_1, title: 'Solitary Directory' } });
    const first = ((await find('lone', reader)).body.results as Row[])[0];
    assert.deepEqual([first.indexer, first.request?.status, first.request?.mine], ['mangaupdates', 'pending', true]);
    // Tower of Tests is ManhuaScraper's series 3 and here; Queued Tower is only in ManhuaScraper so far
    const towers = (await find('tower', reader)).body.results as Row[];
    assert.deepEqual(towers.map((x) => [x.title, x.series_id, x.in_scraper]).sort(), [
      ['Queued Tower', null, true],
      ['Tower of Tests', 3, true],
    ]);
  });

  test('a pasted link is answered once, by its own site', async () => {
    scraper.catalogue.mangadex.push({ indexer_id: 'link-1', title: 'https://mangadex.org/title/link-1', alt_titles: [], year: null, type: null });
    const found = (await find('https://mangadex.org/title/link-1', reader)).body;
    scraper.catalogue.mangadex.pop();
    assert.deepEqual(
      (found.results as Row[]).map((x) => [x.indexer, x.indexer_id, x.source]),
      [['mangadex', 'link-1', 'MangaDex']],
    );
  });

  test('a site that is away is left out and named; ManhuaScraper away: MangaUpdates on our own', async () => {
    scraper.down.add('mangadex');
    const part = (await find('lone', reader)).body;
    assert.deepEqual(
      (part.results as Row[]).map((x) => x.indexer_id),
      ['60001', '60002'],
    );
    assert.deepEqual(part.results[0].also, []);
    assert.deepEqual(
      part.sources.map((x: { name: string; ok: boolean }) => [x.name, x.ok]),
      [
        ['MangaUpdates', true],
        ['MangaDex', false],
        ['PornhwaDB', true],
      ],
    );
    scraper.down.add('mangaupdates').add('pornhwadb');
    const none = await find('lone', reader);
    assert.equal(none.status, 502);
    assert.match(none.body.detail, /did not answer/);
    scraper.down.clear();

    await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: 'http://127.0.0.1:1', scraper_api_key: SCRAPER_KEY } });
    const own = (await find('lone', reader)).body;
    assert.equal(own.own, true);
    assert.deepEqual(
      (own.results as Row[]).map((x) => [x.indexer, x.indexer_id, x.source]),
      [['mangaupdates', '60001', 'MangaUpdates']],
    );
    assert.deepEqual((await r.call('GET', '/api/requests', { token: reader })).body.sources, []);
    // a reader can still ask; the yes waits for ManhuaScraper
    assert.equal(
      (await r.call('POST', '/api/requests', { token: reader, body: { indexer: 'mangaupdates', indexer_id: '60001', title: 'Lone Folder' } })).status,
      201,
    );
  });

  test('apps before 1.18.0 still get MangaUpdates alone, as a list', async () => {
    const old = await r.call('GET', '/api/discover?q=lone', { token: reader });
    assert.ok(Array.isArray(old.body));
    assert.deepEqual(
      old.body.map((x: Row) => [x.indexer, x.indexer_id]),
      [['mangaupdates', '60001']],
    );
    const bare = await readerServer({});
    const t = (await twoUsers(bare)).reader;
    assert.equal((await bare.call('GET', '/api/discover?q=lone&sources=all', { token: t })).status, 503);
    await bare.close();
  });
});
