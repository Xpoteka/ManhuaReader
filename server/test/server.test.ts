import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { checkPassword, hashPassword } from '../auth.ts';
import { toIso } from '../db.ts';
import { nextUp } from '../reading.ts';
import { fakeScraper, type Fake, KEY, type Reader, readerServer, twoUsers } from './helpers.ts';

let scraper: Fake;
let r: Reader;

before(async () => {
  scraper = await fakeScraper();
});
after(async () => {
  await r?.close();
  await scraper.close();
});
beforeEach(async () => {
  await r?.close();
  scraper.series = (await import('./helpers.ts')).library();
  scraper.export = { app: 'ManhuaScraper', version: '3.0.0', users: [], progress: [], shelf: [] };
  scraper.calls.length = 0;
  r = await readerServer(scraper);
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
    const py = 'pbkdf2_sha256$1000$00112233445566778899aabbccddeeff$' + (await import('node:crypto')).pbkdf2Sync('correct horse', Buffer.from('00112233445566778899aabbccddeeff', 'hex'), 1000, 32, 'sha256').toString('hex');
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
    assert.equal((await r.call('GET', `/api/library?token=${token}`)).status, 200); // images: ?token=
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
    assert.deepEqual(list.body.map((u: { username: string }) => u.username), ['owner', 'alice']);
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

describe('the library from ManhuaScraper', () => {
  test('uses the API key, and paths point at this server', async () => {
    const { admin } = await twoUsers(r);
    const lib = await r.call('GET', '/api/library', { token: admin });
    assert.equal(lib.status, 200);
    assert.ok(scraper.keys.every((k) => k === KEY));
    // admins see 18+ only when they choose to (server default: hidden)
    assert.deepEqual(lib.body.map((s: { title: string }) => s.title), ['Paged Saga', 'Tower of Tests']);
    const tower = lib.body[1];
    assert.equal(tower.cover, '/api/series/3/cover');
    assert.equal(tower.chapters, 3);
    assert.equal(tower.unread, 3);
    assert.equal(tower.next.title, 'The Weakest Hunter');
    assert.equal(lib.body[0].poster, '/api/series/2/art/poster?v=a');
    const all = await r.call('GET', '/api/library?all=true', { token: admin });
    assert.equal(all.body.length, 3);
  });

  test('ManhuaScraper unreachable, wrong key, not configured', async () => {
    const { admin } = await twoUsers(r);
    await r.call('PUT', '/api/settings', { token: admin, body: { scraper_api_key: 'wrong' } });
    let res = await r.call('GET', '/api/library', { token: admin });
    assert.equal(res.status, 502);
    assert.match(res.body.detail, /API key/);
    await r.call('PUT', '/api/settings', { token: admin, body: { scraper_api_key: KEY, scraper_url: 'http://127.0.0.1:1' } });
    res = await r.call('GET', '/api/library', { token: admin });
    assert.equal(res.status, 502);
    assert.match(res.body.detail, /Can't reach/);
    const bare = await readerServer(null);
    const s = await bare.call('POST', '/api/setup', { body: { username: 'owner', password: 'owner-pass' } });
    res = await bare.call('GET', '/api/library', { token: s.body.token });
    assert.equal(res.status, 503);
    await bare.close();
  });

  test('settings: the key is never shown, test the connection', async () => {
    const { admin } = await twoUsers(r);
    const s = await r.call('GET', '/api/settings', { token: admin });
    assert.equal(s.body.scraper_url, scraper.url);
    assert.equal(s.body.scraper_api_key_set, true);
    assert.equal(JSON.stringify(s.body).includes(KEY), false);
    const t = await r.call('POST', '/api/settings/test', { token: admin });
    assert.equal(t.status, 200);
    assert.equal(t.body.series, 4);
    const u = await r.call('PUT', '/api/settings', { token: admin, body: { scraper_url: `${scraper.url}/api/`, show_adult_default: true } });
    assert.equal(u.body.scraper_url, scraper.url);
    assert.equal(u.body.show_adult_default, true);
  });

  test('series page: progress, metadata, 18+ tags and relations hidden', async () => {
    const { reader } = await twoUsers(r);
    const s = await r.call('GET', '/api/series/3', { token: reader });
    assert.equal(s.status, 200);
    assert.equal(s.body.description, 'A test');
    assert.equal(s.body.banner, '/api/series/3/art/banner?v=b');
    assert.equal(s.body.characters[0].image, '/api/series/3/art/character-0?v=c');
    assert.deepEqual(s.body.tags.map((t: { name: string }) => t.name), ['Dungeon']);
    assert.deepEqual(s.body.relations.map((x: { title: string }) => x.title), ['Next']);
    assert.equal(s.body.chapter_list[0].progress, null);
    assert.equal(s.body.in_library, false);
    assert.equal((await r.call('GET', '/api/series/1', { token: reader })).status, 404);
    assert.equal((await r.call('GET', '/api/series/99', { token: reader })).status, 404);
  });

  test('chapters, pages and files stream through, with caching', async () => {
    const { reader } = await twoUsers(r);
    const c = await r.call('GET', '/api/chapters/21', { token: reader });
    assert.equal(c.body.pages.length, 5);
    assert.equal(c.body.pages[0].url, '/api/chapters/21/pages/0?v=v1');
    assert.equal(c.body.prev.id, 20);
    assert.equal(c.body.next, null);
    const page = await fetch(`${r.url}${c.body.pages[1].url}&token=${reader}`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), 'page 21/1');
    assert.equal(page.headers.get('content-type'), 'image/jpeg');
    const again = await fetch(`${r.url}${c.body.pages[1].url}&token=${reader}`, { headers: { 'If-None-Match': page.headers.get('etag')! } });
    assert.equal(again.status, 304);
    assert.equal((await r.call('GET', `/api/chapters/21/pages/9?token=${reader}`)).status, 404);
    const cover = await fetch(`${r.url}/api/series/3/cover?token=${reader}`);
    assert.equal(await cover.text(), 'image 3 cover');
    const file = await fetch(`${r.url}/api/chapters/21/file?token=${reader}`);
    assert.match(file.headers.get('content-disposition') ?? '', /c\.cbz/);
    // 18+: hidden for this reader
    assert.equal((await r.call('GET', `/api/chapters/10?token=${reader}`)).status, 404);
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
    assert.deepEqual(cont.body.map((s: { id: number }) => s.id), [3]);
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
    assert.deepEqual(s.body.chapter_list.map((c: { progress: { completed: boolean } | null }) => !!c.progress?.completed), [true, true, false]);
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
    assert.deepEqual(week.body.read.map((x: { chapter_id: number; series_id: number }) => [x.chapter_id, x.series_id]), [[30, 3]]);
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

  test('my library is separate from the server library', async () => {
    const { admin, reader } = await twoUsers(r);
    assert.deepEqual((await r.call('GET', '/api/library?scope=mine', { token: reader })).body, []);
    assert.equal((await r.call('PUT', '/api/shelf/4', { token: reader })).body.in_library, true);
    assert.equal((await r.call('PUT', '/api/shelf/3', { token: reader })).status, 200);
    assert.equal((await r.call('PUT', '/api/shelf/3', { token: reader })).status, 200); // twice is fine
    assert.equal((await r.call('PUT', '/api/shelf/1', { token: reader })).status, 404); // 18+
    const mine = (await r.call('GET', '/api/library?scope=mine', { token: reader })).body;
    assert.deepEqual(mine.map((s: { id: number }) => s.id), [3, 4]); // also without downloads
    assert.equal(mine[0].in_library, true);
    assert.deepEqual((await r.call('GET', '/api/library?scope=mine', { token: admin })).body, []);
    const ups = (await r.call('GET', '/api/updates?scope=mine', { token: reader })).body;
    assert.ok(ups.length && ups.every((u: { series_id: number }) => u.series_id === 3));
    assert.equal((await r.call('GET', '/api/updates?scope=mine', { token: admin })).body.length, 0);
    await r.call('DELETE', '/api/shelf/3', { token: reader });
    assert.deepEqual((await r.call('GET', '/api/library?scope=mine', { token: reader })).body.map((s: { id: number }) => s.id), [4]);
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
  });
});

describe('18+ per account', () => {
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
    assert.ok((await titles(admin)).includes('Night Garden'));
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { allow_adult: false } });
    assert.equal((await titles(reader)).includes('Night Garden'), false);
  });
});

describe('import from ManhuaScraper 2.x', () => {
  const hashes: Record<string, string> = {};
  before(async () => {
    hashes.owner = await hashPassword('owner-2x-pass', 1000);
    hashes.alice = await hashPassword('alice-2x-pass', 1000);
  });
  const exported = () => ({
    app: 'ManhuaScraper', version: '3.0.0',
    users: [
      { id: 1, username: 'owner', password_hash: hashes.owner, role: 'admin', allow_adult: true, show_adult: null, created_at: '2026-12-01T00:00:00+00:00' },
      { id: 2, username: 'alice', password_hash: hashes.alice, role: 'reader', allow_adult: true, show_adult: false, created_at: '2026-12-05T00:00:00+00:00' },
    ],
    progress: [
      { user_id: 1, chapter_id: 30, series_id: 3, page: 3, pages: 4, completed: true, updated_at: '2026-12-04 10:00:00.000000' },
      { user_id: 1, chapter_id: 31, series_id: 3, page: 2, pages: 4, completed: false, updated_at: '2026-12-05 10:00:00.000000' },
      { user_id: 2, chapter_id: 20, series_id: 2, page: 1, pages: 5, completed: false, updated_at: '2026-12-05 11:00:00' },
      { user_id: 7, chapter_id: 20, series_id: 2, page: 1, pages: 5, completed: false, updated_at: '2026-12-05 11:00:00' },
    ],
    shelf: [{ user_id: 1, series_id: 3, added_at: '2026-12-05 09:00:00.000000' }, { user_id: 2, series_id: 2, added_at: null }],
  });

  test('the first start brings everyone over with their passwords and progress', async () => {
    scraper.export = exported();
    const info = await r.call('GET', '/api/server');
    assert.equal(info.body.setup_required, false);
    const owner = await r.call('POST', '/api/login', { body: { username: 'owner', password: 'owner-2x-pass' } });
    assert.equal(owner.status, 200);
    assert.equal(owner.body.role, 'admin');
    const alice = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-2x-pass' } });
    assert.equal(alice.body.role, 'reader');
    const tower = (await r.call('GET', '/api/series/3', { token: owner.body.token })).body;
    assert.deepEqual(tower.chapter_list.map((c: { progress: { page: number } | null }) => c.progress?.page ?? null), [3, 2, null]);
    assert.equal(tower.chapter_list[0].progress.updated_at, '2026-12-04T10:00:00.000Z');
    assert.equal(tower.next.id, 31);
    assert.equal(tower.in_library, true);
    const mine = (await r.call('GET', '/api/library?scope=mine', { token: alice.body.token })).body;
    assert.deepEqual(mine.map((s: { id: number }) => s.id), [2]);
    const me = (await r.call('GET', '/api/me', { token: alice.body.token })).body;
    assert.deepEqual([me.allow_adult, me.show_adult_choice, me.imported], [true, false, true]);
    const s = (await r.call('GET', '/api/settings', { token: owner.body.token })).body;
    assert.deepEqual(s.last_import.users_added, ['owner', 'alice']);
    assert.equal(s.last_import.progress, 3);
    assert.equal(s.last_import.shelf, 2);
  });

  test('importing again changes nothing; newer progress here wins', async () => {
    scraper.export = exported();
    await r.call('GET', '/api/server');
    const owner = (await r.call('POST', '/api/login', { body: { username: 'owner', password: 'owner-2x-pass' } })).body.token;
    await r.call('PUT', '/api/progress/31', { token: owner, body: { page: 3 } });
    const again = await r.call('POST', '/api/settings/import', { token: owner });
    assert.deepEqual(again.body.users_added, []);
    assert.deepEqual(again.body.users_matched, ['owner', 'alice']);
    assert.equal(again.body.progress, 0);
    assert.equal(again.body.shelf, 0);
    const tower = (await r.call('GET', '/api/series/3', { token: owner })).body;
    assert.equal(tower.chapter_list[1].progress.completed, true);
  });

  test('a ManhuaScraper without 2.x accounts: the first account is made here', async () => {
    const info = await r.call('GET', '/api/server');
    assert.equal(info.body.setup_required, true);
    assert.ok(scraper.calls.includes('GET /api/content/reader-export'));
  });
});

describe('web app', () => {
  test('serves the build with an app-route fallback, config.json and healthz', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-web-'));
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div>');
    mkdirSync(join(dir, '_expo'));
    writeFileSync(join(dir, '_expo', 'app.js'), 'x');
    const web = await readerServer(scraper, { webRoot: dir });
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
    const p = (id: number, page: number, completed: boolean) => [id, { chapter_id: id, series_id: 1, page, offset: null, pages: 3, completed, updated_at: '' }] as const;
    assert.equal(nextUp(chs, new Map())?.id, 1);
    assert.equal(nextUp(chs, new Map([p(1, 2, true)]))?.id, 2);
    assert.equal(nextUp(chs, new Map([p(2, 1, false)]))?.id, 2);
    assert.equal(nextUp(chs, new Map([p(1, 2, true), p(2, 2, true), p(3, 2, true)])), null);
    assert.equal(nextUp([], new Map()), null);
  });
});
