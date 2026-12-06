/** ManhuaScraper, optional (1.0.0): the connection, requests for new series, what is still downloading, the release calendar. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { fakeMeta, type FakeMeta, fakeScraper, type FakeScraper, SCRAPER_KEY } from './fakemeta.ts';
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
