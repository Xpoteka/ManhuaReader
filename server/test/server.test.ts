import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { checkPassword, hashPassword } from '../auth.ts';
import { toIso } from '../db.ts';
import { longestSitting, nextUp } from '../reading.ts';
import { fakeMeta, type FakeMeta } from './fakemeta.ts';
import { COVER } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let meta: FakeMeta;
let r: Reader;

before(async () => {
  meta = await fakeMeta();
});
after(async () => {
  await r?.close();
  await meta.close();
});
beforeEach(async () => {
  await r?.close();
  meta.calls.length = 0;
  r = await readerServer({ metadataUrls: meta.urls });
});

describe('passwords', () => {
  test('hashes like ManhuaScraper 2.x and checks them', async () => {
    const h = await hashPassword('correct horse', 1000);
    assert.match(h, /^pbkdf2_sha256\$1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    assert.equal(await checkPassword('correct horse', h), true);
    assert.equal(await checkPassword('wrong', h), false);
    assert.equal(await checkPassword('x', null), false);
    assert.equal(await checkPassword('x', 'md5$1$2$3'), false);
    // made by Python: hashlib.pbkdf2_hmac("sha256", b"correct horse", bytes.fromhex("00112233445566778899aabbccddeeff"), 1000).hex()
    const py =
      'pbkdf2_sha256$1000$00112233445566778899aabbccddeeff$' +
      (await import('node:crypto')).pbkdf2Sync('correct horse', Buffer.from('00112233445566778899aabbccddeeff', 'hex'), 1000, 32, 'sha256').toString('hex');
    assert.equal(await checkPassword('correct horse', py), true);
  });
});

describe('first start and sign-in', () => {
  test('a fresh server asks for the first account, once', async () => {
    const info = await r.call('GET', '/api/server');
    assert.equal(info.body.app, 'ManhuaReader');
    assert.equal(info.body.setup_required, true);
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'x', password: 'y' } })).status, 409);
    assert.equal((await r.call('POST', '/api/setup', { body: { username: 'owner', password: 'short' } })).status, 400);
    const setup = await r.call('POST', '/api/setup', { body: { username: 'owner', password: 'owner-pass' } });
    assert.equal(setup.status, 200);
    assert.equal(setup.body.user.role, 'admin');
    assert.equal((await r.call('POST', '/api/setup', { body: { username: 'other', password: 'other-pass' } })).status, 409);
    const me = await r.call('GET', '/api/me', { token: setup.body.token });
    assert.equal(me.body.username, 'owner');
    assert.equal(me.body.admin, true);
    assert.equal((await r.call('GET', '/api/server')).body.setup_required, false);
  });

  test('sign in, wrong password, sign out, lockout', async () => {
    await twoUsers(r);
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'nope' } })).status, 401);
    const ok = await r.call('POST', '/api/login', { body: { username: 'ALICE', password: 'alice-pass', device: 'Pixel' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.role, 'reader');
    const token = ok.body.token;
    assert.equal((await r.call('GET', '/api/library', { token })).status, 200);
    assert.equal((await r.call('GET', `/api/library?token=${token}`)).status, 401); // ?token= only on picture routes (1.5.0)
    assert.equal((await r.call('POST', '/api/logout', { token })).status, 200);
    assert.equal((await r.call('GET', '/api/library', { token })).status, 401);
    for (let i = 0; i < 10; i++) await r.call('POST', '/api/login', { body: { username: 'alice', password: 'nope' } });
    const locked = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
  });

  test('readers are kept out of admin endpoints', async () => {
    const { reader } = await twoUsers(r);
    assert.equal((await r.call('GET', '/api/users', { token: reader })).status, 403);
    assert.equal((await r.call('GET', '/api/settings', { token: reader })).status, 403);
    assert.equal((await r.call('GET', '/api/users')).status, 401);
  });

  test('CORS for the API, and preflight', async () => {
    const res = await fetch(`${r.url}/api/server`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  });
});

describe('accounts', () => {
  test('change own password: every device signs out, this one gets a new token', async () => {
    const { reader } = await twoUsers(r);
    const other = (await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } })).body.token;
    assert.equal((await r.call('PUT', '/api/me', { token: reader, body: { password: 'new-alice-pass', current_password: 'bad' } })).status, 400);
    const res = await r.call('PUT', '/api/me', { token: reader, body: { password: 'new-alice-pass', current_password: 'alice-pass' } });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal((await r.call('GET', '/api/me', { token: other })).status, 401);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).status, 401);
    assert.equal((await r.call('GET', '/api/me', { token: res.body.token })).status, 200);
  });

  test('admins add, change, sign out and remove users; always one admin', async () => {
    const { admin, reader, readerId } = await twoUsers(r);
    const list = await r.call('GET', '/api/users', { token: admin });
    assert.deepEqual(
      list.body.map((u: { username: string }) => u.username),
      ['owner', 'alice'],
    );
    assert.equal(list.body[0].you, true);
    assert.equal((await r.call('POST', '/api/users', { token: admin, body: { username: 'Alice', password: 'whatever1' } })).status, 400);
    const changed = await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { role: 'admin' } });
    assert.equal(changed.body.allow_adult, true);
    const ownerId = list.body[0].id;
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { role: 'reader' } });
    assert.equal((await r.call('PUT', `/api/users/${ownerId}`, { token: admin, body: { role: 'reader' } })).status, 400);
    assert.equal((await r.call('POST', `/api/users/${readerId}/logout`, { token: admin })).status, 200);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).status, 401);
    assert.equal((await r.call('DELETE', `/api/users/${ownerId}`, { token: admin })).status, 400);
    assert.equal((await r.call('DELETE', `/api/users/${readerId}`, { token: admin })).status, 200);
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } })).status, 401);
  });
});

describe('the library folder', () => {
  test('series and chapters come from the folder, with the ids from manhua.json', async () => {
    const { admin } = await twoUsers(r);
    const lib = await r.call('GET', '/api/library', { token: admin });
    assert.equal(lib.status, 200);
    // admins see 18+ only when they choose to (server default: hidden)
    assert.deepEqual(
      lib.body.map((s: { title: string }) => s.title),
      ['Paged Saga', 'Tower of Tests'],
    );
    const tower = lib.body[1];
    assert.equal(tower.id, 3);
    assert.equal(tower.cover, '/api/series/3/cover');
    assert.equal(tower.chapters, 3);
    assert.equal(tower.unread, 3);
    assert.equal(tower.next.id, 30);
    assert.equal(tower.next.title, 'The Weakest Hunter');
    assert.equal(lib.body[0].poster, null); // no metadata yet
    const all = await r.call('GET', '/api/library?all=true', { token: admin });
    assert.deepEqual(
      all.body.map((s: { title: string }) => s.title),
      ['Paged Saga', 'Tower of Tests', 'Waiting'],
    );
    assert.equal(all.body[2].id, 4);
  });

  test('metadata from AniList and MangaUpdates: series page, 18+ tags and relations hidden', async () => {
    const { reader } = await twoUsers(r);
    let s = await r.call('GET', '/api/series/3', { token: reader });
    assert.equal(s.body.metadata, 'pending');
    await r.app.metadata.run();
    assert.ok(meta.calls.includes('anilist id 1003'));
    assert.ok(meta.calls.includes('mangaupdates 50003'));
    assert.ok(meta.calls.includes('anilist mal 2002'));
    s = await r.call('GET', '/api/series/3', { token: reader });
    assert.equal(s.status, 200);
    assert.equal(s.body.metadata, 'ready');
    assert.equal(s.body.description, 'A test');
    assert.deepEqual(s.body.authors, ['Writer-A', 'H-goon']);
    assert.match(s.body.banner, /^\/api\/series\/3\/art\/banner\?v=\w+$/);
    assert.match(s.body.characters[0].image, /^\/api\/series\/3\/art\/character-0\?v=/);
    assert.deepEqual(
      s.body.tags.map((t: { name: string }) => t.name),
      ['Dungeon'],
    );
    assert.deepEqual(
      s.body.relations.map((x: { title: string; series_id: number | null }) => [x.title, x.series_id]),
      [['Next', 2]],
    );
    assert.equal(s.body.total_chapters, 120); // MangaUpdates' latest chapter
    assert.equal(s.body.chapter_list[0].progress, null);
    assert.equal(s.body.in_library, false);
    assert.equal((await r.call('GET', '/api/series/1', { token: reader })).status, 404);
    assert.equal((await r.call('GET', '/api/series/99', { token: reader })).status, 404);
    // the poster from AniList, found by the MyAnimeList id in manhua.json
    const paged = (await r.call('GET', '/api/library', { token: reader })).body[0];
    assert.match(paged.poster, /^\/api\/series\/2\/art\/poster\?v=/);
    const art = await fetch(`${r.url}${paged.poster}&token=${reader}`);
    assert.equal(art.status, 200);
    assert.equal(art.headers.get('content-type'), 'image/png');
    const n = meta.calls.length;
    await fetch(`${r.url}${paged.poster}&token=${reader}`); // kept on disk
    assert.equal(meta.calls.length, n);
  });

  test('chapters, pages and files come from the CBZ files, with caching', async () => {
    const { reader } = await twoUsers(r);
    const c = await r.call('GET', '/api/chapters/21', { token: reader });
    assert.equal(c.status, 200);
    assert.equal(c.body.pages.length, 5);
    assert.equal(typeof c.body.series_type, 'string'); // the app starts the reader by it (1.36.0)
    assert.match(c.body.pages[0].url, /^\/api\/chapters\/21\/pages\/0\?v=\w+$/);
    assert.deepEqual([c.body.pages[0].width, c.body.pages[0].height, c.body.pages[4].height], [100, 200, 900]);
    assert.equal(c.body.prev.id, 20);
    assert.equal(c.body.next, null);
    const page = await fetch(`${r.url}${c.body.pages[1].url}&token=${reader}`); // a deflated entry
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await page.arrayBuffer());
    assert.ok(bytes.includes(Buffer.from('ps2/1')));
    const again = await fetch(`${r.url}${c.body.pages[1].url}&token=${reader}`, { headers: { 'If-None-Match': page.headers.get('etag')! } });
    assert.equal(again.status, 304);
    assert.equal((await r.call('GET', `/api/chapters/21/pages/9?token=${reader}`)).status, 404);
    const cover = await fetch(`${r.url}/api/series/3/cover?token=${reader}`);
    assert.deepEqual(Buffer.from(await cover.arrayBuffer()), COVER);
    const first = await fetch(`${r.url}/api/series/2/cover?token=${reader}`); // no cover file: the first page
    assert.equal(first.headers.get('content-type'), 'image/png');
    const file = await fetch(`${r.url}/api/chapters/21/file?token=${reader}`);
    assert.match(file.headers.get('content-disposition') ?? '', /Chapter%202\.cbz/);
    assert.equal(
      Buffer.from(await file.arrayBuffer())
        .subarray(0, 2)
        .toString(),
      'PK',
    );
    // 18+: hidden for this reader
    assert.equal((await r.call('GET', '/api/chapters/10', { token: reader })).status, 404);
    assert.equal((await r.call('GET', `/api/chapters/10/pages/0?token=${reader}`)).status, 404);
    assert.equal((await r.call('GET', `/api/series/1/cover?token=${reader}`)).status, 404);
    assert.equal((await r.call('GET', `/api/series/3/art/..%2Fetc?token=${reader}`)).status, 404);
  });
});

describe('reading progress and my library', () => {
  test('progress is saved per user, finishing marks read, next chapter follows', async () => {
    const { admin, reader } = await twoUsers(r);
    let p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 1 } });
    assert.deepEqual([p.body.page, p.body.pages, p.body.completed], [1, 4, false]);
    let tower = (await r.call('GET', '/api/library', { token: reader })).body.find((s: { id: number }) => s.id === 3);
    assert.equal(tower.next.id, 30);
    assert.equal(tower.next.progress.page, 1);
    assert.ok(tower.last_read_at);
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 50 } });
    assert.deepEqual([p.body.page, p.body.completed], [3, true]);
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 0 } }); // reading again keeps it read
    assert.equal(p.body.completed, true);
    tower = (await r.call('GET', '/api/library', { token: reader })).body.find((s: { id: number }) => s.id === 3);
    assert.deepEqual([tower.read, tower.unread, tower.next.id], [1, 2, 31]);
    // the admin's progress is their own
    const mine = (await r.call('GET', '/api/library', { token: admin })).body.find((s: { id: number }) => s.id === 3);
    assert.equal(mine.read, 0);
    const cont = await r.call('GET', '/api/continue', { token: reader });
    assert.deepEqual(
      cont.body.map((s: { id: number }) => s.id),
      [3],
    );
    assert.equal((await r.call('GET', '/api/continue', { token: admin })).body.length, 0);
    assert.equal((await r.call('PUT', '/api/progress/10', { token: reader, body: { page: 0 } })).status, 404); // 18+
    assert.equal((await r.call('PUT', '/api/progress/999', { token: reader, body: { page: 0 } })).status, 404);
  });

  test('the place within a page is kept, and apps that send it say when a chapter is finished', async () => {
    const { reader } = await twoUsers(r);
    let p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 1, offset: 0.4567891 } });
    assert.deepEqual([p.body.page, p.body.offset, p.body.completed], [1, 0.4568, false]);
    const ch = await r.call('GET', '/api/chapters/30', { token: reader });
    assert.deepEqual([ch.body.progress.page, ch.body.progress.offset], [1, 0.4568]);
    // the place alone (1.43.2)
    const alone = await r.call('GET', '/api/progress/30', { token: reader });
    assert.deepEqual([alone.body.progress.page, alone.body.progress.offset], [1, 0.4568]);
    assert.deepEqual((await r.call('GET', '/api/progress/31', { token: reader })).body, { progress: null });
    assert.equal((await r.call('GET', '/api/progress/10', { token: reader })).status, 404); // 18+
    // the top of a long last page is not its end
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3, offset: 0.1 } });
    assert.equal(p.body.completed, false);
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3, offset: 0.9, completed: true } });
    assert.equal(p.body.completed, true);
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 0, offset: 0.2 } }); // reading it again keeps it read
    assert.equal(p.body.completed, true);
    // an app without offsets: the place is the top of the page
    p = await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 2 } });
    assert.equal(p.body.offset, null);
    assert.equal((await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 1, offset: 2 } })).status, 400);
    assert.equal((await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 1, offset: 'half' } })).status, 400);
    // marking read forgets the place within the page
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [31] } });
    await r.call('PUT', '/api/progress/31', { token: reader, body: { page: 1, offset: 0.5 } });
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [31] } });
    const s = await r.call('GET', '/api/series/3', { token: reader });
    assert.equal(s.body.chapter_list[1].progress.offset, null);
  });

  test('mark read and unread, by chapter or a series up to a number', async () => {
    const { reader } = await twoUsers(r);
    let res = await r.call('POST', '/api/progress', { token: reader, body: { series_id: 3, up_to: 2 } });
    assert.equal(res.body.changed, 2);
    let s = await r.call('GET', '/api/series/3', { token: reader });
    assert.deepEqual(
      s.body.chapter_list.map((c: { progress: { completed: boolean } | null }) => !!c.progress?.completed),
      [true, true, false],
    );
    assert.equal(s.body.next.id, 32);
    res = await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [31], read: false } });
    s = await r.call('GET', '/api/series/3', { token: reader });
    assert.equal(s.body.chapter_list[1].progress, null);
  });

  test('the reading week counts chapters read to their end, once, and not those marked read', async () => {
    const { admin, reader } = await twoUsers(r);
    const before = new Date(Date.now() - 1000).toISOString();
    await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 1 } });
    let week = await r.call('GET', `/api/week?since=${encodeURIComponent(before)}`, { token: reader });
    assert.deepEqual(week.body.read, []);
    await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3 } }); // the last page
    await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 0 } }); // reading it again counts once
    await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3 } });
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [31] } }); // marked, not read
    week = await r.call('GET', `/api/week?since=${encodeURIComponent(before)}`, { token: reader });
    assert.deepEqual(
      week.body.read.map((x: { chapter_id: number; series_id: number }) => [x.chapter_id, x.series_id]),
      [[30, 3]],
    );
    assert.ok(Date.parse(week.body.read[0].completed_at) >= Date.parse(before));
    assert.equal((await r.call('GET', '/api/week', { token: admin })).body.read.length, 0); // per user
    // since is limited to 35 days back; a bad one is refused
    const old = await r.call('GET', '/api/week?since=2000-01-01T00:00:00Z', { token: reader });
    assert.ok(Date.parse(old.body.since) > Date.now() - 36 * 86_400_000);
    assert.equal((await r.call('GET', '/api/week?since=soon', { token: reader })).status, 400);
    // marked unread and read to the end again counts again
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [30], read: false } });
    await r.call('PUT', '/api/progress/30', { token: reader, body: { completed: true } });
    week = await r.call('GET', `/api/week?since=${encodeURIComponent(before)}`, { token: reader });
    assert.equal(week.body.read.length, 1);
  });

  test('a reader’s totals: chapters read, the longest sitting, when reading began (1.31.0)', async () => {
    const { admin, reader } = await twoUsers(r);
    let stats = (await r.call('GET', '/api/me/stats', { token: reader })).body;
    assert.deepEqual(stats, { chapters_read: 0, series_finished: 0, longest_sitting: { minutes: 0, chapters: 0 }, reading_since: null });
    await r.call('PUT', '/api/progress/30', { token: reader, body: { completed: true } });
    await r.call('PUT', '/api/progress/31', { token: reader, body: { completed: true } });
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [20] } }); // marked read counts, but is no sitting
    await r.call('PUT', '/api/progress/21', { token: reader, body: { page: 1 } }); // begun, not read
    stats = (await r.call('GET', '/api/me/stats', { token: reader })).body;
    assert.equal(stats.chapters_read, 3);
    assert.equal(stats.series_finished, 0); // Tower of Tests is ongoing
    assert.deepEqual(stats.longest_sitting, { minutes: 0, chapters: 2 });
    assert.ok(Date.parse(stats.reading_since) <= Date.now());
    assert.equal((await r.call('GET', '/api/me/stats', { token: admin })).body.chapters_read, 0); // per user
    assert.equal((await r.call('GET', '/api/me/stats')).status, 401);
  });

  test('the longest sitting: finishes at most 30 minutes apart are one (1.31.0)', () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 14, 20, 0) + min * 60_000).toISOString();
    assert.deepEqual(longestSitting([]), { minutes: 0, chapters: 0 });
    assert.deepEqual(longestSitting([at(0)]), { minutes: 0, chapters: 1 });
    // 0, 20, 45 is one sitting of 45 minutes; 120 starts another; any order
    assert.deepEqual(longestSitting([at(45), at(0), at(120), at(20)]), { minutes: 45, chapters: 3 });
    // more chapters beat a longer time
    assert.deepEqual(longestSitting([at(0), at(29), at(100), at(101), at(102)]), { minutes: 2, chapters: 3 });
    assert.deepEqual(longestSitting(['soon', at(0)]), { minutes: 0, chapters: 1 });
  });

  test('my library is separate from the server library', async () => {
    const { admin, reader } = await twoUsers(r);
    assert.deepEqual((await r.call('GET', '/api/library?scope=mine', { token: reader })).body, []);
    assert.equal((await r.call('PUT', '/api/shelf/4', { token: reader })).body.in_library, true);
    assert.equal((await r.call('PUT', '/api/shelf/3', { token: reader })).status, 200);
    assert.equal((await r.call('PUT', '/api/shelf/3', { token: reader })).status, 200); // twice is fine
    assert.equal((await r.call('PUT', '/api/shelf/1', { token: reader })).status, 404); // 18+
    const mine = (await r.call('GET', '/api/library?scope=mine', { token: reader })).body;
    assert.deepEqual(
      mine.map((s: { id: number }) => s.id),
      [3, 4],
    ); // also without downloads
    assert.equal(mine[0].in_library, true);
    assert.deepEqual((await r.call('GET', '/api/library?scope=mine', { token: admin })).body, []);
    const ups = (await r.call('GET', '/api/updates?scope=mine', { token: reader })).body;
    assert.ok(ups.length && ups.every((u: { series_id: number }) => u.series_id === 3));
    assert.equal((await r.call('GET', '/api/updates?scope=mine', { token: admin })).body.length, 0);
    await r.call('DELETE', '/api/shelf/3', { token: reader });
    assert.deepEqual(
      (await r.call('GET', '/api/library?scope=mine', { token: reader })).body.map((s: { id: number }) => s.id),
      [4],
    );
  });

  test('updates: newest first, with progress, 18+ left out', async () => {
    const { reader } = await twoUsers(r);
    await r.call('PUT', '/api/progress/32', { token: reader, body: { page: 1 } });
    const ups = (await r.call('GET', '/api/updates?limit=3', { token: reader })).body;
    assert.equal(ups.length, 3);
    assert.ok(ups.every((u: { series_id: number }) => u.series_id !== 1));
    assert.equal(ups[0].id, 32);
    assert.equal(ups[0].progress.page, 1);
    assert.equal(ups[0].cover, '/api/series/3/cover');
    assert.equal(ups[0].series_title, 'Tower of Tests');
  });
  test('updates per series: the newest chapter of each, and cards say when chapters arrived', async () => {
    const { reader } = await twoUsers(r);
    const ups = (await r.call('GET', '/api/updates?per_series=true&limit=50', { token: reader })).body as {
      series_id: number;
      downloaded_at: string;
      id: number;
    }[];
    const ids = ups.map((u) => u.series_id);
    assert.ok(ids.length >= 2);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(!ids.includes(1)); // 18+ hidden
    const sorted = [...ups].sort((a, b) => b.downloaded_at.localeCompare(a.downloaded_at));
    assert.deepEqual(
      ups.map((u) => u.series_id),
      sorted.map((u) => u.series_id),
    );
    const all = (await r.call('GET', '/api/updates?limit=200', { token: reader })).body as { series_id: number; id: number }[];
    assert.ok(all.length > ups.length);
    const cards = (await r.call('GET', '/api/library', { token: reader })).body as { id: number; updated_at: string | null; added_at: string }[];
    for (const u of ups) assert.equal(cards.find((c) => c.id === u.series_id)?.updated_at, u.downloaded_at);
    assert.ok(cards.every((c) => typeof c.added_at === 'string'));
    await r.call('PUT', '/api/shelf/4', { token: reader });
    const mine = (await r.call('GET', '/api/updates?per_series=true&scope=mine', { token: reader })).body as { series_id: number }[];
    assert.ok(mine.every((u) => u.series_id === 4));
  });
  test("releases: a day at a time in the reader's time zone, one entry per series a day, paged back", async () => {
    const { reader } = await twoUsers(r);
    const db = r.app.db;
    db.prepare("UPDATE lib_chapters SET added_at = '2026-12-01T10:00:00.000Z'").run();
    const late = (db.prepare('SELECT id FROM lib_chapters WHERE series_id = 3 ORDER BY number DESC LIMIT 1').get() as { id: number }).id;
    db.prepare("UPDATE lib_chapters SET added_at = '2026-12-03T23:30:00.000Z' WHERE id = ?").run(late);
    type Page = {
      days: { day: string; items: { series_id: number; count: number; first: { id: number }; last: { id: number }; unread: number; in_library: boolean }[] }[];
      more: boolean;
      before: string | null;
    };
    const get = async (q: string) => (await r.call('GET', `/api/releases?${q}`, { token: reader })).body as Page;
    let page = await get('before=2026-12-10&days=1&tz=60');
    assert.deepEqual(
      page.days.map((d) => d.day),
      ['2026-12-04'],
    ); // 23:30 UTC is the next day an hour east
    assert.equal(page.days[0].items.length, 1);
    assert.equal(page.days[0].items[0].series_id, 3);
    assert.equal(page.days[0].items[0].count, 1);
    assert.equal(page.days[0].items[0].last.id, late);
    assert.equal(page.more, true);
    assert.equal(page.before, '2026-12-04');
    page = await get(`before=${page.before}&days=14&tz=60`);
    assert.deepEqual(
      page.days.map((d) => d.day),
      ['2026-12-01'],
    );
    const ids = page.days[0].items.map((g) => g.series_id);
    assert.equal(new Set(ids).size, ids.length); // one entry per series
    assert.ok(!ids.includes(1)); // 18+ hidden
    const tower = page.days[0].items.find((g) => g.series_id === 3)!;
    assert.ok(tower.count > 1 && tower.unread === tower.count);
    assert.notEqual(tower.first.id, tower.last.id);
    assert.equal(page.more, false);
    assert.equal(page.before, null);
    assert.equal((await get('before=2026-12-10&days=1&tz=0')).days[0].day, '2026-12-03');
    assert.equal((await r.call('GET', '/api/releases?before=yesterday', { token: reader })).status, 400);

    // releases uses the lib_chapters_added index rather than scanning every chapter
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT c.added_at FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
         WHERE c.gone_at IS NULL AND s.gone_at IS NULL AND c.added_at < ? ORDER BY c.added_at DESC LIMIT 1`,
      )
      .all('2026-12-10T00:00:00.000Z') as { detail: string }[];
    assert.ok(
      plan.some((p) => p.detail.includes('lib_chapters_added')),
      `expected lib_chapters_added index in plan: ${JSON.stringify(plan)}`,
    );

    // ETag revalidation returns 304 when unchanged
    const firstRes = await r.call('GET', '/api/releases?before=2026-12-10&days=14&tz=0', { token: reader });
    const etag = firstRes.headers.get('etag');
    assert.ok(etag);
    const cachedRes = await fetch(`${r.url}/api/releases?before=2026-12-10&days=14&tz=0`, {
      headers: { Authorization: `Bearer ${reader}`, 'If-None-Match': etag! },
    });
    assert.equal(cachedRes.status, 304);
  });
});

describe('18+ per account', () => {
  test('a new reader sees none before choosing it, whatever the server default (1.47.0)', async () => {
    const { admin } = await twoUsers(r);
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: true } });
    const made = await r.call('POST', '/api/users', { token: admin, body: { username: 'newcomer', password: 'long enough 1', allow_adult: true } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const token = (await r.call('POST', '/api/login', { body: { username: 'newcomer', password: 'long enough 1' } })).body.token;
    const me = (await r.call('GET', '/api/me', { token })).body;
    assert.equal(me.show_adult, false);
    for (const path of ['/api/library?scope=server', '/api/home', '/api/for-you', '/api/updates', '/api/releases?days=30&tz=0'])
      assert.ok(!JSON.stringify((await r.call('GET', path, { token })).body).includes('Night Garden'), path);
    await r.call('PUT', '/api/me', { token, body: { show_adult: true } });
    assert.ok(JSON.stringify((await r.call('GET', '/api/library?scope=server', { token })).body).includes('Night Garden'));
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: false } });
  });

  test('readers only when allowed; their own choice; the server default', async () => {
    const { admin, reader, readerId } = await twoUsers(r);
    const titles = async (t: string) => (await r.call('GET', '/api/library', { token: t })).body.map((s: { title: string }) => s.title);
    assert.equal((await r.call('PUT', '/api/me', { token: reader, body: { show_adult: true } })).status, 403);
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { allow_adult: true } });
    let me = await r.call('PUT', '/api/me', { token: reader, body: { show_adult: true } });
    assert.equal(me.body.show_adult, true);
    assert.ok((await titles(reader)).includes('Night Garden'));
    me = await r.call('PUT', '/api/me', { token: reader, body: { reset_show_adult: true } });
    assert.equal(me.body.show_adult_choice, null);
    assert.equal((await titles(reader)).includes('Night Garden'), false);
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: true } });
    assert.ok((await titles(reader)).includes('Night Garden'));
    // the admin never chose: hidden, until they follow the server default
    assert.equal((await titles(admin)).includes('Night Garden'), false);
    await r.call('PUT', '/api/me', { token: admin, body: { reset_show_adult: true } });
    assert.ok((await titles(admin)).includes('Night Garden'));
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { allow_adult: false } });
    assert.equal((await titles(reader)).includes('Night Garden'), false);
  });
});

describe('web app', () => {
  test('serves the build with an app-route fallback, config.json and healthz', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-web-'));
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div>');
    mkdirSync(join(dir, '_expo'));
    writeFileSync(join(dir, '_expo', 'app.js'), 'x');
    const web = await readerServer({ webRoot: dir, lib: null });
    const index = await fetch(`${web.url}/series/3`);
    assert.equal(await index.text(), '<div id="root"></div>');
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    const js = await fetch(`${web.url}/_expo/app.js`);
    assert.match(js.headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await fetch(`${web.url}/../../etc/passwd`)).status, 200); // normalized: the app
    assert.deepEqual(await (await fetch(`${web.url}/config.json`)).json(), { server: '', same_origin: true });
    assert.equal(await (await fetch(`${web.url}/healthz`)).text(), 'ok\n');
    assert.equal((await fetch(`${web.url}/api/nothing`)).status, 404);
    await web.close();
  });
});

describe('helpers', () => {
  test('dates from ManhuaScraper become ISO in UTC', () => {
    assert.equal(toIso('2026-12-04 10:00:00.000000'), '2026-12-04T10:00:00.000Z');
    assert.equal(toIso('2026-12-04T10:00:00+01:00'), '2026-12-04T09:00:00.000Z');
    assert.equal(toIso(null), null);
    assert.equal(toIso('nonsense'), null);
  });

  test('next up', () => {
    const chs = [1, 2, 3].map((n) => ({ id: n, number: n, title: null, volume: null, label: '', pages: 3, published_at: null }));
    const p = (id: number, page: number, completed: boolean) =>
      [id, { chapter_id: id, series_id: 1, page, offset: null, pages: 3, completed, updated_at: '' }] as const;
    assert.equal(nextUp(chs, new Map())?.id, 1);
    assert.equal(nextUp(chs, new Map([p(1, 2, true)]))?.id, 2);
    assert.equal(nextUp(chs, new Map([p(2, 1, false)]))?.id, 2);
    assert.equal(nextUp(chs, new Map([p(1, 2, true), p(2, 2, true), p(3, 2, true)])), null);
    assert.equal(nextUp([], new Map()), null);
  });
});
