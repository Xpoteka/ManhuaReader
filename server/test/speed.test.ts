/** 1.13.0: people's pages that never wait for another site, pictures kept ahead and in smaller copies. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { ArtStore, sizedUrl, sizesHint, sizesOf } from '../artwork.ts';
import { Gate, moreUrgent, Throttle, type Ticket } from '../pace.ts';
import { fakeMeta, type FakeMeta } from './fakemeta.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: () => boolean, ms = 4_000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error('waited too long');
    await sleep(10);
  }
}

describe('pace', () => {
  // the line's own timer doesn't keep the server running (it is unref'd), so something here has to keep the test alive
  let alive: ReturnType<typeof setInterval>;
  before(() => {
    alive = setInterval(() => {}, 1_000);
  });
  after(() => clearInterval(alive));

  test('what somebody waits for goes first, and what nobody waits for keeps to the steady pace', async () => {
    const t = new Throttle(40, 3);
    const order: string[] = [];
    const go = (name: string, who: Ticket | 'now' | 'soon' | 'idle') => t.wait(who).then(() => order.push(name));
    const start = Date.now();
    // a full bucket: the idle one takes a token (the bucket is full), then three more stand in line
    const all = [go('idle-1', 'idle'), go('idle-2', 'idle'), go('soon', 'soon'), go('now-1', 'now'), go('now-2', 'now')];
    await Promise.all(all);
    assert.deepEqual(order, ['idle-1', 'now-1', 'now-2', 'soon', 'idle-2']);
    // the two "now" took what was in the bucket at once; the idle one waited for it to be full again
    assert.ok(Date.now() - start >= 100, `${Date.now() - start} ms`);
    assert.ok(moreUrgent('now', 'soon') && moreUrgent('soon', 'idle') && !moreUrgent('idle', 'idle'));
  });

  test('a look-up becomes urgent while it waits; a site that says "too many" is left alone', async () => {
    const t = new Throttle(30, 2);
    await t.wait('now');
    await t.wait('now'); // the bucket is empty
    const order: string[] = [];
    const mine: Ticket = { urgency: 'idle' };
    const a = t.wait('idle').then(() => order.push('other'));
    const b = t.wait(mine).then(() => order.push('mine'));
    mine.urgency = 'now'; // somebody opened the page
    t.nudge();
    await Promise.all([a, b]);
    assert.deepEqual(order, ['mine', 'other']);

    const paused = new Throttle(10, 2);
    paused.pause(120);
    const start = Date.now();
    await paused.wait('now');
    assert.ok(Date.now() - start >= 110, `${Date.now() - start} ms`);

    // the site's own count is nearly used up (another app on the same network): nothing is taken for granted
    const seen = new Throttle(60, 5);
    seen.observe(2);
    const from = Date.now();
    await seen.wait('now');
    assert.ok(Date.now() - from >= 50, `${Date.now() - from} ms`);

    // after a restart the bucket is not full: what the server before this one used is not known
    const fresh = new Throttle(40, 3, 1);
    const began = Date.now();
    await fresh.wait('now');
    assert.ok(Date.now() - began < 30);
    await fresh.wait('now');
    assert.ok(Date.now() - began >= 35, `${Date.now() - began} ms`);

    // no gap (the tests): no line at all
    await new Throttle(0).wait('idle');
  });

  test('a gate lets a few through at a time', async () => {
    const gate = new Gate(2);
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 7 }, () =>
        gate.run(async () => {
          most = Math.max(most, ++running);
          await sleep(5);
          running--;
        }),
      ),
    );
    assert.equal(most, 2);
  });
});

describe('smaller copies of pictures', () => {
  test('where each site keeps them', () => {
    const cover = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx30002-abc.jpg';
    assert.equal(sizedUrl(cover, 'm'), 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/medium/bx30002-abc.jpg');
    assert.equal(sizedUrl(cover, 's'), 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/small/bx30002-abc.jpg');
    assert.equal(sizesOf(cover), 'ms');
    assert.equal(sizesHint(cover), '&sizes=ms');
    // what AniList calls "large" for a person's works is 230 wide already: only the small copy is smaller
    const medium = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/medium/bx30002-abc.jpg';
    assert.equal(sizedUrl(medium, 'm'), null);
    assert.equal(sizesOf(medium), 's');
    const face = 'https://s4.anilist.co/file/anilistcdn/staff/large/n96879-xyz.png';
    assert.equal(sizedUrl(face, 's'), 'https://s4.anilist.co/file/anilistcdn/staff/medium/n96879-xyz.png');
    assert.equal(sizedUrl(face, 'm'), null);
    assert.equal(sizedUrl('https://uploads.mangadex.org/covers/abc-def/file.jpg.512.jpg', 'm'), 'https://uploads.mangadex.org/covers/abc-def/file.jpg.256.jpg');
    assert.equal(sizedUrl('https://cdn.mangaupdates.com/image/i123456.jpg', 's'), 'https://cdn.mangaupdates.com/image/thumb/i123456.jpg');
    // anything else has none, and its path carries no hint
    assert.equal(sizesOf('https://example.com/a.jpg'), '');
    assert.equal(sizesHint('https://example.com/a.jpg'), '');
    assert.equal(sizesOf('https://s4.anilist.co/file/anilistcdn/media/manga/banner/30002-x.jpg'), '');
  });
});

describe('the picture store', () => {
  let meta: FakeMeta;
  let dir: string;
  before(async () => {
    meta = await fakeMeta();
    dir = mkdtempSync(join(tmpdir(), 'mr-art-'));
  });
  after(async () => {
    await meta.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('a picture is fetched once, found again after a restart, and one that is not there is left alone', async () => {
    const art = new ArtStore(dir);
    const url = `${meta.url}/img/once.png`;
    const before = meta.calls.length;
    assert.equal(art.find('a', 'p', url), null);
    // two who ask at the same moment: one request
    const [x, y] = await Promise.all([art.get('a', 'p', url), art.get('a', 'p', url)]);
    assert.equal(x.path, y.path);
    assert.equal(x.type, 'image/png');
    await art.get('a', 'p', url);
    assert.equal(meta.calls.length - before, 1);
    assert.deepEqual(readdirSync(join(dir, 'a')), [x.path.split('/').pop()]); // no half-written file left behind
    // another address is another file
    const other = await art.get('a', 'p', `${meta.url}/img/other.png`);
    assert.notEqual(other.key, x.key);

    // after a restart it is read from the folder, not fetched
    const again = new ArtStore(dir);
    assert.equal(again.find('a', 'p', url)?.path, x.path);
    assert.equal((await again.warm('a', 'p', url))?.path, x.path);
    assert.equal(again.warmed, 0);
    assert.equal(meta.calls.length - before, 2);

    // fetched ahead of time: kept, and counted
    const ahead = await again.warm('b', 'w', `${meta.url}/img/ahead.png`);
    assert.ok(ahead && again.find('b', 'w', `${meta.url}/img/ahead.png`));
    assert.equal(again.warmed, 1);

    // a picture the site doesn't have: an error, and not asked for again
    const gone = `${meta.url}/nothing/here.png`;
    await assert.rejects(art.get('a', 'p', gone), /not available/);
    assert.equal(await art.warm('a', 'p', gone), null);
    // a kept file somebody took away is fetched again
    art.forget(x);
    rmSync(x.path);
    assert.equal(art.find('a', 'p', url), null);
    assert.equal((await art.get('a', 'p', url)).path, x.path);
  });
});

describe("a person's page never waits for another site", () => {
  let meta: FakeMeta;
  let r: Reader | null = null;
  before(async () => {
    meta = await fakeMeta();
  });
  after(async () => {
    await r?.close();
    await meta.close();
  });
  beforeEach(async () => {
    await r?.close();
    r = null;
  });

  type Brief = { id: number; name: string; kind: string; image: string | null };

  async function withTower() {
    r = await readerServer({ metadataUrls: meta.urls });
    const { admin } = await twoUsers(r);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    await r.app.metadata.run();
    const credits = (await r.call('GET', '/api/series/3', { token: admin })).body.credits as Brief[];
    return { r, admin, credits, writer: credits.find((c) => c.name === 'Writer A')! };
  }

  test('it answers with what it has, and a second request waits for the rest', async () => {
    const { r, admin, writer } = await withTower();
    const start = meta.calls.length;
    // at once: who they are and what is on this server, before anything was looked up
    const first = (await r.call('GET', `/api/people/${writer.id}?wait=0`, { token: admin })).body;
    assert.equal(first.details, 'pending');
    assert.equal(first.name, 'Writer A');
    assert.equal(first.description, null);
    assert.ok(first.works.some((w: { title: string; series_id: number | null }) => w.title === 'Tower of Tests' && w.series_id === 3));
    assert.ok(first.works.every((w: { series_id: number | null }) => w.series_id !== null));

    // the request that waits gets everything; the look-up started by the first one is not made twice
    const full = (await r.call('GET', `/api/people/${writer.id}?wait=20`, { token: admin })).body;
    assert.equal(full.details, 'ready');
    assert.equal(full.description, 'Writes towers.');
    assert.ok(full.works.some((w: { title: string }) => w.title === 'First Steps'));
    // one request to AniList brought their facts and all their works
    assert.equal(meta.calls.slice(start).filter((c) => c === 'anilist staff 501').length, 1);

    // for later (nobody is on the page): the same answer
    const ahead = (await r.call('GET', `/api/people/${writer.id}?wait=0&ahead=1`, { token: admin })).body;
    assert.equal(ahead.details, 'ready');
    assert.equal((await r.call('GET', `/api/people/${writer.id}?wait=99`, { token: admin })).status, 400);
    assert.equal((await r.call('GET', `/api/people/${writer.id}?wait=soon`, { token: admin })).status, 400);
  });

  test('pictures are served from the disk, to be kept for good, in the size asked for when there is one', async () => {
    const { r, admin, writer } = await withTower();
    await r.call('GET', `/api/people/${writer.id}?wait=20`, { token: admin });
    const page = (await r.call('GET', `/api/people/${writer.id}`, { token: admin })).body;
    const pic = await r.call('GET', page.image, { token: admin });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/png');
    assert.match(pic.headers.get('cache-control')!, /max-age=31536000, immutable/);
    const etag = pic.headers.get('etag')!;
    assert.ok(etag);
    assert.equal((await r.call('GET', page.image, { token: admin, headers: { 'If-None-Match': etag } })).status, 304);

    // this site keeps no smaller copies: no hint in the path, and asking for one gives the picture itself
    assert.doesNotMatch(page.image, /sizes=/);
    const before = meta.calls.length;
    const small = await r.call('GET', `${page.image}&size=s`, { token: admin });
    assert.equal(small.status, 200);
    assert.equal(small.headers.get('etag'), etag);
    assert.equal(meta.calls.length, before); // from the disk
    // a size this server doesn't know (a newer app): the picture itself
    assert.equal((await r.call('GET', `${page.image}&size=huge`, { token: admin })).headers.get('etag'), etag);

    // a series' poster the same way
    const tower = (await r.call('GET', '/api/series/3', { token: admin })).body;
    const poster = await r.call('GET', `${tower.poster}&size=m`, { token: admin });
    assert.equal(poster.status, 200);
    assert.match(poster.headers.get('cache-control')!, /immutable/);
  });

  test('ahead of time: the people of a series somebody opens, then everyone, writers and artists first', async () => {
    const { r, admin, credits, writer } = await withTower();
    const people = r.app.people;
    const names = new Map(credits.map((c) => [c.id, c.name]));

    // the order of the warm-up: those who write, draw or publish (most series first), then the rest
    const line = people.backlog().map((id) => names.get(id) ?? `#${id}`);
    assert.equal(line[0], 'Writer A');
    const translator = line.indexOf('Trans Lator');
    for (const main of ['Writer A', 'Artist B (Studio X)', 'Big Webtoon', 'Hyeon-Gun']) assert.ok(line.indexOf(main) < translator, main);

    // off (the tests that count requests): opening a series looks nobody up
    const calls = meta.calls.length;
    people.prefetch(3);
    await sleep(30);
    assert.equal(meta.calls.length, calls);

    // on: opening the series looks its people up and keeps their pictures, without anybody asking for them
    people.ahead = true;
    people.art.quietMs = 0;
    // (nothing asked of the sites for a moment: the pictures fetched ahead are all in)
    const settled = async () => {
      for (let n = -1; n !== meta.calls.length; ) {
        n = meta.calls.length;
        await sleep(120);
      }
    };
    people.prefetch(3);
    await until(() => people.backlog().every((id) => !names.has(id)));
    const page = (await r.call('GET', `/api/people/${writer.id}?wait=0`, { token: admin })).body;
    assert.equal(page.details, 'ready');
    await until(() => meta.calls.includes('image writer.png') && meta.calls.includes('image first.png'));
    await settled();
    assert.ok(people.art.warmed >= 2);
    // their picture and the covers of their works are on the disk before the page asks for them
    const stable = meta.calls.length;
    assert.equal((await r.call('GET', page.image, { token: admin })).status, 200);
    const first = page.works.find((w: { title: string }) => w.title === 'First Steps');
    assert.equal((await r.call('GET', first.image, { token: admin })).status, 200);
    assert.equal(meta.calls.length, stable);

    // the warm-up takes everyone who is left, once
    await people.warm();
    assert.deepEqual(people.backlog(), []);
    await settled();
    const done = meta.calls.length;
    await people.warm();
    people.prefetch(3);
    await settled();
    assert.equal(meta.calls.length, done);
  });
});

/** 1.41.1: a big library was read whole again after every single look-up, and nobody got an answer meanwhile. */
describe('details stored for one series', () => {
  test('change that series without reading every chapter, or every other series’ details, again', async () => {
    const meta = await fakeMeta();
    const r = await readerServer({ metadataUrls: meta.urls });
    const { library, metadata, db } = r.app;
    const prepare = db.prepare.bind(db);
    try {
      const other = library.allSeries().find((s) => s.id !== 3)!;
      await metadata.refresh(other.id); // the first one after a scan reads them all, once
      const before = library.allSeries();
      const read: string[] = [];
      db.prepare = (sql: string) => (read.push(sql), prepare(sql));
      await metadata.refresh(3);
      metadata.setAdult(other.id, true);
      const after = library.allSeries();
      assert.deepEqual(
        read.filter((sql) => /^SELECT (?!1\b).* FROM (lib_chapters|lib_series|series_meta) *(WHERE gone_at IS NULL)?$/.test(sql)),
        [],
      );
      // the new details are there, and the chapters as they were
      assert.ok(library.seriesById(3)!.poster);
      assert.equal(library.seriesById(other.id)!.adult, true);
      assert.deepEqual(
        after.map((s) => [s.id, s.chapter_list.map((c) => c.id), s.updated_at, s.arrived_chapter]),
        before.map((s) => [s.id, s.chapter_list.map((c) => c.id), s.updated_at, s.arrived_chapter]),
      );
      // a scan's changes still count
      library.touch();
      library.allSeries();
      assert.ok(read.some((sql) => /FROM lib_chapters WHERE gone_at IS NULL/.test(sql)));

      // list/tag/For-You lookups use compact in-memory summaries without hitting SQLite for full metadata blobs
      const beforeSummaryReads = read.length;
      assert.ok(metadata.summary(3));
      assert.ok(metadata.hasData(3));
      assert.ok(metadata.facts(3));
      assert.equal(read.length, beforeSummaryReads);
    } finally {
      db.prepare = prepare;
      await r.close();
      await meta.close();
    }
  });
});
