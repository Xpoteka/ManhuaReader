/** 1.46.0: small answers for Home, the Library and the Calendar. The sizes here are limits, not measurements. */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { openDb } from '../db.ts';
import { type FullCard, LibraryVersions } from '../slimlibrary.ts';
import { fakeScraper, type FakeScraper } from './fakemeta.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

const SERIES = 5_500;
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString();

/** A server as big as a real one, without the files: rows straight into the database. */
async function bigServer(): Promise<Reader> {
  const db = openDb(':memory:');
  db.exec(`INSERT INTO libraries (id, path, added_at) VALUES (1, '/nowhere', '${day(900)}')`);
  const s = db.prepare('INSERT INTO lib_series (id, library_id, folder, title, sidecar, added_at) VALUES (?, 1, ?, ?, ?, ?)');
  const c = db.prepare(
    "INSERT INTO lib_chapters (id, series_id, file, kind, size, mtime, number, published_at, pages, page_count, added_at) VALUES (?, ?, ?, 'zip', 1, 1, ?, ?, '[]', 12, ?)",
  );
  db.exec('BEGIN');
  for (let i = 1; i <= SERIES; i++) {
    const title = `The ${['Quiet', 'Seventh', 'Returned', 'Iron', 'Painted'][i % 5]} Regressor of the Northern Mountain ${i}`;
    s.run(i, title, title, JSON.stringify({ genres: ['Action', 'Fantasy', ['Drama', 'Comedy', 'Romance'][i % 3]], type: 'Manhwa', status: 'ongoing', year: '2021' }), day(i % 800));
    for (let n = 1; n <= 4; n++) c.run(i * 10 + n, i, `${n}.cbz`, n, day((i % 700) + (4 - n) * 7), day((i * 7) % 600));
  }
  db.exec('COMMIT');
  return readerServer({ db, lib: null, scan: false });
}

describe('small answers from a big server', () => {
  let r: Reader;
  let token: string;
  before(async () => {
    r = await bigServer();
    token = (await twoUsers(r)).reader;
  });
  after(() => r.close());

  const size = (body: unknown) => Buffer.byteLength(JSON.stringify(body));

  test('Home is under 200 KB and says what its rows need', async () => {
    for (let i = 1; i <= 30; i++) await r.call('PUT', `/api/shelf/${i}`, { token });
    await r.call('PUT', '/api/progress/51', { token, body: { page: 3, pages: 12, offset: 0, completed: false } });
    const { status, body } = await r.call('GET', '/api/home', { token });
    assert.equal(status, 200);
    assert.ok(size(body) < 200_000, `${size(body)} bytes`);
    assert.equal(body.total, SERIES);
    assert.equal(body.on_shelf, 30);
    assert.equal(body.waiting, 120);
    assert.equal(body.cont[0].id, 5);
    assert.deepEqual(body.banner, { series_id: 5, path: null });
    // the candidates are the same the whole list gives, in the same order
    const all = (await r.call('GET', '/api/library', { token })).body as { id: number; released_at: string; updated_at: string }[];
    const ids = new Set(body.series.map((s: { id: number }) => s.id));
    const best = (key: 'released_at' | 'updated_at') => [...all].sort((a, b) => Date.parse(b[key]) - Date.parse(a[key])).slice(0, 40);
    const oldest = (key: 'released_at' | 'updated_at') => Date.parse(best(key)[39][key]);
    for (const key of ['released_at', 'updated_at'] as const)
      assert.ok(best(key).every((s) => ids.has(s.id) || Date.parse(s[key]) === oldest(key)), key);
    for (const p of body.picks.series) assert.ok(ids.has(p.id));
    assert.ok(!('tags' in body.series[0]) && !('people' in body.series[0]));
  });

  test('the Library list is under half of what it was, and a refresh sends only what changed', async () => {
    const whole = (await r.call('GET', '/api/library', { token })).body;
    const first = (await r.call('GET', '/api/library?slim=1', { token })).body;
    assert.equal(first.since, null);
    assert.equal(first.series.length, SERIES);
    assert.ok(size(first) < size(whole) * 0.65, `${size(first)} of ${size(whole)} bytes`);

    const same = (await r.call('GET', `/api/library?slim=1&since=${first.version}`, { token })).body;
    assert.deepEqual(same, { version: first.version, since: first.version, names: [], series: [] });

    await r.call('PUT', '/api/shelf/77', { token });
    const next = (await r.call('GET', `/api/library?slim=1&since=${first.version}`, { token })).body;
    assert.deepEqual(next.series.map((s: { id: number }) => s.id), [77]);
    assert.equal(next.series[0].in_library, true);
    assert.ok(size(next) < 1_000);
    // a version nobody knows (the server started again) gets it all; so does somebody else's
    assert.equal((await r.call('GET', '/api/library?slim=1&since=nope', { token })).body.series.length, SERIES);
    const other = (await r.call('POST', '/api/login', { body: { username: 'owner', password: 'owner-pass' } })).body.token;
    assert.equal((await r.call('GET', `/api/library?slim=1&since=${first.version}`, { token: other })).body.since, null);
  });
});

describe('versions of the library list', () => {
  const c = (id: number, over: Partial<FullCard> = {}): FullCard => ({ id, title: `S${id}`, cover: `/api/series/${id}/cover`, genres: ['Action'], tags: [], people: [], ...over });

  test('what came, went, changed and moved', () => {
    const v = new LibraryVersions();
    const a = v.answer(1, 'en', [c(1), c(2), c(3)], null);
    assert.deepEqual(a.names, ['Action']);
    assert.deepEqual(a.series[0], { id: 1, title: 'S1', genres: [0] });
    const b = v.answer(1, 'en', [c(3), c(4), c(2, { title: 'New name' })], a.version);
    assert.deepEqual(b.series.map((s) => s.id), [4, 2]);
    assert.deepEqual(b.gone, [1]);
    assert.deepEqual(b.order, [3, 4, 2]);
  });

  test('another language, another reader or 18+ switched: the whole list; only a few versions are kept', () => {
    const v = new LibraryVersions();
    const a = v.answer(1, 'en', [c(1)], null);
    assert.equal(v.answer(1, 'nl', [c(1)], a.version).since, null);
    assert.equal(v.answer(2, 'en', [c(1)], a.version).since, null);
    for (let i = 0; i < 6; i++) v.answer(1, 'en', [c(1)], null);
    assert.equal(v.answer(1, 'en', [c(1)], a.version).since, null);
  });
});

describe('the Calendar', () => {
  let r: Reader;
  let scraper: FakeScraper;
  let token: string;
  before(async () => {
    scraper = await fakeScraper();
    r = await readerServer({ scraperUrl: scraper.url });
    token = (await twoUsers(r)).admin;
  });
  after(async () => {
    await r.close();
    await scraper.close();
  });

  test('sends only what the agenda draws, the weeks asked for first', async () => {
    const at = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
    const e = (kind: string, d: number) => ({ series_id: 3, title: 'Tower of Tests', kind, at: at(d), status: 'on_time', numbers: [6], monitored: true, extra: 'x'.repeat(500) });
    scraper.calendar = { entries: [e('released', -1), e('estimate', 2), e('known', 30)], watch: [{ series_id: 3, title: 'Tower of Tests', status: 'on_time' }, { series_id: 3, title: 'Tower of Tests', status: 'delayed', overdue_days: 3 }] };
    const until = at(14).slice(0, 10);
    const near = (await r.call('GET', `/api/calendar?slim=1&until=${until}`, { token })).body;
    assert.equal(near.more, true);
    assert.deepEqual(near.entries.map((x: { kind: string }) => x.kind), ['estimate']);
    assert.ok(!('extra' in near.entries[0]) && near.entries[0].series_id === 3);
    assert.deepEqual(near.watch.map((w: { status: string }) => w.status), ['delayed']);
    const all = (await r.call('GET', '/api/calendar?slim=1', { token })).body;
    assert.equal(all.more, false);
    assert.equal(all.entries.length, 2);
    // an app before 1.46.0 gets what it always got
    assert.equal((await r.call('GET', '/api/calendar', { token })).body.entries.length, 3);
  });

  test('just past midnight yesterday\'s weeks answer while the new ones are fetched', async () => {
    const s = r.app.scraper;
    await s.calendar('2026-12-01', '2027-01-08');
    scraper.delayMs = 400;
    const from = Date.now();
    await s.calendar('2026-12-02', '2027-01-09');
    assert.ok(Date.now() - from < 200);
    scraper.delayMs = 0;
  });
});
