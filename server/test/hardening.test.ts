/** 1.34.0: findings of a security review, each with the behaviour that closes it. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import type { EventEmitter } from 'node:events';
import { createServer, get as httpGet, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { HASH_LIMITS, hashLoad, inHashSlot } from '../auth.ts';
import { HttpError, openFile, pipeFile, sendJson } from '../http.ts';
import { listHas, networkConfig, originOf, parseAddressList } from '../net.ts';
import { MAX_LINE, Shrinker } from '../shrink.ts';
import { codeAt, stepAt } from '../totp.ts';
import { MAX_ENTRY_BYTES, readEntry, readEntryAsync, withZip, ZipError } from '../zip.ts';
import { makeBookLibrary } from './bookfixtures.ts';
import { png, zip } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader;
beforeEach(async () => {
  r = await readerServer();
});
afterEach(async () => {
  await r.close();
});

/** A request as Cloudflare Tunnel or Caddy forwards it from a visitor at `ip`. */
const internet = (ip = '203.0.113.7') => ({ 'X-Forwarded-For': ip, 'X-Forwarded-Proto': 'https', 'CF-Connecting-IP': ip });

describe('wrong passwords sent at once', () => {
  test('tries sent together are counted before they are checked: no more than ten get through', async () => {
    await twoUsers(r);
    const tries = await Promise.all(
      Array.from({ length: 25 }, (_, i) => r.call('POST', '/api/login', { body: { username: `nobody${i}`, password: 'nope' }, headers: internet('198.51.100.9') })),
    );
    const statuses = tries.map((t) => t.status);
    assert.equal(statuses.filter((s) => s === 401).length, 10);
    assert.equal(statuses.filter((s) => s === 429).length, 15);
    assert.ok(tries.find((t) => t.status === 429)!.headers.get('retry-after'));
    // the right password waits as well now
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('198.51.100.9') })).status, 429);
  });

  test('one account: after four wrong passwords, of six tries sent at once one is checked', async () => {
    await twoUsers(r);
    for (let i = 0; i < 4; i++) await r.call('POST', '/api/login', { body: { username: 'alice', password: 'wrong' }, headers: internet(`192.0.2.${i + 1}`) });
    const tries = await Promise.all(
      Array.from({ length: 6 }, (_, i) => r.call('POST', '/api/login', { body: { username: 'alice', password: 'wrong' }, headers: internet(`192.0.2.${i + 50}`) })),
    );
    assert.equal(tries.filter((t) => t.status === 401).length, 1);
    assert.equal(tries.filter((t) => t.status === 429).length, 5);
  });

  test('two-step codes sent at once are limited the same way', async () => {
    await twoUsers(r);
    const reader = (await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } })).body.token;
    const start = await r.call('POST', '/api/me/two-factor', { token: reader, body: { current_password: 'alice-pass' } });
    await r.call('POST', '/api/me/two-factor/confirm', { token: reader, body: { code: codeAt(start.body.secret, stepAt()) } });
    // the right password without a code isn't a wrong try
    for (let i = 0; i < 12; i++)
      assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('198.51.100.20') })).status, 401);
    r.app.accounts.succeeded('198.51.100.20', 'alice');
    const tries = await Promise.all(
      Array.from({ length: 12 }, () =>
        r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', code: '000000' }, headers: internet('198.51.100.21') }),
      ),
    );
    assert.ok(tries.filter((t) => t.status === 401).length <= 5, tries.map((t) => t.status).join());
    assert.ok(tries.some((t) => t.status === 429));
  });

  test('a wrong current password on the account page counts and locks out like a sign-in', async () => {
    const { reader } = await twoUsers(r);
    for (let i = 0; i < 5; i++) {
      const bad = await r.call('PUT', '/api/me', { token: reader, body: { username: 'alice2', current_password: 'wrong' }, headers: internet('198.51.100.30') });
      assert.equal(bad.status, 400);
    }
    const slowed = await r.call('PUT', '/api/me', { token: reader, body: { username: 'alice2', current_password: 'alice-pass' }, headers: internet('198.51.100.30') });
    assert.equal(slowed.status, 429);
    assert.equal(r.app.accounts.accountWait('alice') > 0, true);
    const log = r.app.accounts.logEntries({}).filter((e) => e.event === 'password_check_failed');
    assert.equal(log.length, 5);
  });
});

describe('password hashing', () => {
  test('at most a few at once, a short line, and 429 past it', async () => {
    const was = { ...HASH_LIMITS };
    HASH_LIMITS.slots = 2;
    HASH_LIMITS.queue = 3;
    const gates: (() => void)[] = [];
    const held = () => new Promise<void>((go) => gates.push(go));
    try {
      const running = Array.from({ length: 5 }, () => inHashSlot(held));
      await new Promise((go) => setImmediate(go));
      assert.deepEqual(hashLoad(), { running: 2, waiting: 3 });
      await assert.rejects(
        inHashSlot(held),
        (e: unknown) => e instanceof HttpError && e.status === 429 && e.headers['Retry-After'] === '2',
      );
      while (gates.length || hashLoad().running) {
        gates.shift()?.();
        await new Promise((go) => setImmediate(go));
      }
      await Promise.all(running);
      assert.deepEqual(hashLoad(), { running: 0, waiting: 0 });
    } finally {
      Object.assign(HASH_LIMITS, was);
    }
  });

  test('a full line answers sign-ins with 429 and Retry-After', async () => {
    await twoUsers(r);
    const was = { ...HASH_LIMITS };
    HASH_LIMITS.slots = 1;
    HASH_LIMITS.queue = 0;
    let release!: () => void;
    const busy = inHashSlot(() => new Promise<void>((go) => (release = go)));
    try {
      const refused = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('192.0.2.100') });
      assert.equal(refused.status, 429);
      assert.equal(refused.headers.get('retry-after'), '2');
      release();
      await busy;
      assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('192.0.2.101') })).status, 200);
    } finally {
      Object.assign(HASH_LIMITS, was);
    }
  });
});

describe('two-step sign-in for admins', () => {
  test('an admin turns it on from the home network only; a reader from anywhere', async () => {
    const { admin, reader } = await twoUsers(r);
    const away = await r.call('POST', '/api/me/two-factor', { token: admin, body: { current_password: 'owner-pass' }, headers: internet() });
    assert.equal(away.status, 403);
    assert.equal(away.body.admin_needs, 'home');
    assert.equal((await r.call('POST', '/api/me/two-factor', { token: reader, body: { current_password: 'alice-pass' }, headers: internet() })).status, 200);
    // at home it works as before, and this device counts as two-step signed in
    const start = await r.call('POST', '/api/me/two-factor', { token: admin, body: { current_password: 'owner-pass' } });
    assert.equal(start.status, 200);
    const on = await r.call('POST', '/api/me/two-factor/confirm', { token: admin, body: { code: codeAt(start.body.secret, stepAt()) } });
    assert.equal(on.status, 200);
    assert.equal(on.body.admin_here, true);
  });

  test('confirming from the internet never makes a sign-in two-step', async () => {
    const { admin } = await twoUsers(r);
    // started at home, confirmed from outside (a phone that left the Wi-Fi): refused for an admin
    const start = await r.call('POST', '/api/me/two-factor', { token: admin, body: { current_password: 'owner-pass' } });
    const away = await r.call('POST', '/api/me/two-factor/confirm', { token: admin, body: { code: codeAt(start.body.secret, stepAt()) }, headers: internet() });
    assert.equal(away.status, 403);
    assert.equal((await r.call('GET', '/api/users', { token: admin, headers: internet() })).status, 403);
    // a reader confirming from outside gets it on, without the sign-in counting as two-step
    const login = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
    const s = await r.call('POST', '/api/me/two-factor', { token: login.body.token, body: { current_password: 'alice-pass' }, headers: internet() });
    const on = await r.call('POST', '/api/me/two-factor/confirm', { token: login.body.token, body: { code: codeAt(s.body.secret, stepAt()) }, headers: internet() });
    assert.equal(on.status, 200);
    assert.equal(on.body.two_factor, true);
    const devices = (await r.call('GET', '/api/me/sessions', { token: login.body.token })).body as { current: boolean; two_factor: boolean }[];
    assert.equal(devices.find((d) => d.current)!.two_factor, false);
  });
});

describe('files that go away, and broken addresses', () => {
  test('a chapter file taken away after the scan answers 404, and the server goes on', async () => {
    const { reader } = await twoUsers(r);
    const path = r.app.library.chapterFile(30)!;
    unlinkSync(path);
    assert.equal((await fetch(`${r.url}/api/chapters/30/file?token=${reader}`)).status, 404);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).status, 200);
  });

  test('a file that fails while it is sent ends that answer only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-pipe-'));
    const path = join(dir, 'big.bin');
    writeFileSync(path, Buffer.alloc(4 * 1024 * 1024, 7));
    const server = createServer((req, res) => {
      void (async () => {
        const file = (await openFile(path))!;
        res.writeHead(200, { 'Content-Length': file.size });
        if (req.url === '/broken') await file.handle.close(); // the read fails once streaming starts
        pipeFile(res, file);
      })();
    });
    await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await assert.rejects(fetch(`${url}/broken`).then((x) => x.arrayBuffer()));
      // a reader who stops halfway: the file is closed, nothing is thrown
      const ctl = new AbortController();
      const half = await fetch(`${url}/ok`, { signal: ctl.signal });
      ctl.abort();
      await half.arrayBuffer().catch(() => {});
      const whole = await fetch(`${url}/ok`);
      assert.equal((await whole.arrayBuffer()).byteLength, 4 * 1024 * 1024);
    } finally {
      server.closeAllConnections();
      await new Promise((go) => server.close(go));
    }
  });

  test('a reader who leaves while the file is opened: it is closed too (1.40.0)', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'mr-left-')), 'cover.png');
    writeFileSync(path, Buffer.alloc(1024, 7));
    let closed: () => void = () => {};
    const done = new Promise<void>((go) => (closed = go));
    const server = createServer((req, res) => {
      void (async () => {
        const file = (await openFile(path))!;
        (file.handle as unknown as EventEmitter).once('close', closed); // missing in Node's types
        await new Promise((go) => res.once('close', go));
        pipeFile(res, file);
      })();
    });
    await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await assert.rejects(fetch(url, { signal: AbortSignal.timeout(50) }));
      let late: NodeJS.Timeout | undefined;
      await Promise.race([done, new Promise((_, no) => (late = setTimeout(() => no(new Error('left open')), 2_000)))]);
      clearTimeout(late);
    } finally {
      server.closeAllConnections();
      await new Promise((go) => server.close(go));
    }
  });

  test('an address that can not be decoded answers 400 without a stack trace in the log', async () => {
    const { reader } = await twoUsers(r);
    const logged: unknown[] = [];
    const was = console.error;
    console.error = (...a: unknown[]) => void logged.push(a);
    try {
      const bad = await r.call('GET', '/api/series/%E0%A4%A', { token: reader });
      assert.equal(bad.status, 400);
      assert.equal((await fetch(`${r.url}/%E0%A4%A`)).status < 500, true);
    } finally {
      console.error = was;
    }
    assert.deepEqual(logged, []);
  });
});

describe('the library list', () => {
  test('an unchanged list answers 304 to its ETag', async () => {
    const { reader } = await twoUsers(r);
    const first = await fetch(`${r.url}/api/library`, { headers: { Authorization: `Bearer ${reader}` } });
    const etag = first.headers.get('etag')!;
    assert.match(etag, /^W\/"/);
    assert.equal(first.headers.get('cache-control'), 'private, no-cache');
    await first.arrayBuffer();
    const again = await fetch(`${r.url}/api/library`, { headers: { Authorization: `Bearer ${reader}`, 'If-None-Match': etag } });
    assert.equal(again.status, 304);
    // something changes: a new list
    await r.call('PUT', '/api/shelf/3', { token: reader, body: {} });
    const mine = await fetch(`${r.url}/api/library`, { headers: { Authorization: `Bearer ${reader}`, 'If-None-Match': etag } });
    assert.equal(mine.status, 200);
    await mine.arrayBuffer();
  });

  test('big answers are gzipped off the main thread, the same bytes for the same content', async () => {
    const data = Array.from({ length: 4000 }, (_, i) => ({ id: i, title: `Series number ${i}`, tags: ['Action', 'Murim', 'Regression'] }));
    const server = createServer((_req, res) => sendJson(res, 200, data));
    await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      for (let i = 0; i < 2; i++) {
        const got = await fetch(url, { headers: { 'Accept-Encoding': 'gzip' } });
        assert.equal(got.headers.get('content-encoding'), 'gzip');
        assert.deepEqual(await got.json(), data);
      }
    } finally {
      await new Promise((go) => server.close(go));
    }
  });
});

describe('CBZ files that unpack to too much', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'mr-zip-'));

  test('an entry bigger than the cap, or one that inflates past what it claims, is refused', async () => {
    const was = MAX_ENTRY_BYTES.value;
    MAX_ENTRY_BYTES.value = 1024 * 1024;
    try {
      const path = join(dir(), 'bomb.cbz');
      writeFileSync(path, zip([{ name: '001.png', data: Buffer.alloc(3 * 1024 * 1024), deflate: true }, { name: '002.png', data: png(10, 10) }]));
      withZip(path, (fd, entries) => {
        assert.throws(() => readEntry(fd, entries[0]), ZipError);
        assert.equal(readEntry(fd, entries[1]).length, png(10, 10).length);
      });
      await assert.rejects(readEntryAsync(path, withZip(path, (_fd, e) => e[0])), ZipError);
      // the header lies: it says 10 bytes, the stream holds megabytes
      const lie = zip([{ name: '001.png', data: Buffer.alloc(3 * 1024 * 1024), deflate: true }]);
      const cdAt = lie.readUInt32LE(lie.length - 22 + 16);
      lie.writeUInt32LE(10, cdAt + 24);
      lie.writeUInt32LE(10, 22);
      const liar = join(dir(), 'liar.cbz');
      writeFileSync(liar, lie);
      withZip(liar, (fd, entries) => {
        assert.equal(entries[0].size, 10);
        assert.throws(() => readEntry(fd, entries[0]), ZipError);
      });
      await assert.rejects(readEntryAsync(liar, withZip(liar, (_fd, e) => e[0])), ZipError);
    } finally {
      MAX_ENTRY_BYTES.value = was;
    }
  });

  test('an entry that claims bytes past the end of the file is left out', () => {
    const data = zip([{ name: '001.png', data: png(10, 10) }]);
    const cdAt = data.readUInt32LE(data.length - 22 + 16);
    data.writeUInt32LE(0x7fffffff, cdAt + 20); // compressed size: two gigabytes
    const path = join(dir(), 'short.cbz');
    writeFileSync(path, data);
    assert.deepEqual(
      withZip(path, (_fd, e) => e),
      [],
    );
  });

  test('a page that unpacks to too much answers an error, and the server goes on', async () => {
    const { reader } = await twoUsers(r);
    const was = MAX_ENTRY_BYTES.value;
    const path = r.app.library.chapterFile(30)!;
    const pages = withZip(path, (_fd, e) => e.length);
    MAX_ENTRY_BYTES.value = 16; // every page is too big now
    try {
      const res = await fetch(`${r.url}/api/chapters/30/pages/0?token=${reader}`);
      assert.equal(res.status, 500);
      assert.ok(pages > 0);
    } finally {
      MAX_ENTRY_BYTES.value = was;
    }
    assert.equal((await fetch(`${r.url}/api/chapters/30/pages/0?token=${reader}`)).status, 200);
  });
});

describe('page copies', () => {
  test('a made-up ?v= names the same copy as the real one: no new copies, no new ETags', async () => {
    const { reader } = await twoUsers(r);
    const chapter = (await r.call('GET', '/api/chapters/30', { token: reader })).body;
    const real = new URL(chapter.pages[0].url, r.url).searchParams.get('v');
    const a = await fetch(`${r.url}/api/chapters/30/pages/0?v=${real}&token=${reader}`);
    const b = await fetch(`${r.url}/api/chapters/30/pages/0?v=${'x'.repeat(500)}&token=${reader}`);
    assert.equal(a.headers.get('etag'), b.headers.get('etag'));
    assert.ok(a.headers.get('etag')!.includes(real!));
    await a.arrayBuffer();
    await b.arrayBuffer();
  });

  test('the line of copies made ahead of time is bounded', async () => {
    const s = new Shrinker({ dataDir: mkdtempSync(join(tmpdir(), 'mr-sh-')), quiet: true, convert: () => new Promise<Uint8Array>(() => {}) });
    for (let i = 0; i < MAX_LINE + 50; i++) s.ahead(`page:1:v:${i}`, 'image/png', { width: 720, quality: 82 }, () => png(10, 10));
    assert.ok(s.pending <= MAX_LINE, String(s.pending));
    assert.ok(s.skipped >= 49);
    await s.close();
  });

  test('copies past the budget go, the least recently used first', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mr-sh-'));
    const s = new Shrinker({ dataDir, quiet: true, budgetBytes: 10_000, convert: async () => new Uint8Array(0) });
    const sub = join(dataDir, 'shrunk', 'ab');
    mkdirSync(sub, { recursive: true });
    for (let i = 0; i < 10; i++) {
      const p = join(sub, `${i}.webp`);
      writeFileSync(p, Buffer.alloc(2_000));
      const t = new Date(Date.now() - (10 - i) * 60_000); // 0 is the oldest
      utimesSync(p, t, t);
    }
    const removed = await s.prune();
    const left = readdirSync(sub).sort();
    assert.equal(removed, 6);
    assert.deepEqual(left, ['6.webp', '7.webp', '8.webp', '9.webp']);
    assert.equal(await s.prune(), 0);
    await s.close();
  });
});

describe("Chaptarr's upcoming books and 18+", () => {
  test('18+ upcoming books and their covers stay hidden from readers without 18+; covers are kept a while', async () => {
    let coverCalls = 0;
    const fake = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname;
      const json = (d: unknown) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(d));
      };
      if (p === '/api/v1/rootfolder' || p === '/api/v1/author' || p === '/api/v1/book') return json([]);
      if (p === '/api/v1/calendar')
        return json([
          { id: 5, title: 'Plain Book', releaseDate: '2027-02-01T00:00:00Z', genres: ['Fantasy'], images: [{ url: '/x' }] },
          { id: 6, title: 'Spicy Book', releaseDate: '2027-02-02T00:00:00Z', genres: ['Romance', 'Erotica'], images: [{ url: '/x' }] },
        ]);
      if (/^\/api\/v1\/MediaCover\/Books\/\d+\/cover\.jpg$/.test(p)) {
        coverCalls++;
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        return res.end(png(20, 30, 'an upcoming cover'));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((go) => fake.listen(0, '127.0.0.1', go));
    const books = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` });
    try {
      const { admin, reader } = await twoUsers(books);
      const up = (token: string) => books.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01', { token });
      assert.deepEqual(
        (await up(reader)).body.items.map((i: { title: string }) => i.title),
        ['Plain Book'],
      );
      const cover = (id: number, token: string) => fetch(`${books.url}/api/chaptarr/covers/${id}?token=${token}`);
      assert.equal((await cover(6, reader)).status, 404);
      assert.equal((await cover(99, reader)).status, 404); // never on a calendar
      assert.equal((await cover(5, reader)).status, 200);
      assert.equal((await cover(5, reader)).status, 200);
      assert.equal(coverCalls, 1);
      // the admin sees 18+
      await books.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
      assert.equal((await up(admin)).body.items.length, 2);
      assert.equal((await cover(6, admin)).status, 200);
    } finally {
      await books.close();
      await new Promise((go) => fake.close(go));
    }
  });
});

describe('home network and trusted proxies', () => {
  const req = (socket: string, headers: Record<string, string> = {}) =>
    ({ socket: { remoteAddress: socket }, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) }) as unknown as IncomingMessage;

  test('ranges, IPv4 and IPv6', () => {
    const list = parseAddressList('192.168.1.0/24, fd00::/8, 2001:db8::1, 64:ff9b::/96', '');
    for (const ip of ['192.168.1.7', 'fd12:3456::1', '2001:db8::1', '2001:0db8:0:0:0:0:0:1', '64:ff9b::1.2.3.4', '::ffff:192.168.1.9']) assert.ok(listHas(list, ip), ip);
    for (const ip of ['192.168.2.7', '172.17.0.1', '2001:db8::2', 'fe80::1', 'nonsense']) assert.ok(!listHas(list, ip), ip);
    assert.ok(listHas(parseAddressList('cloudflare', ''), '104.16.1.1'));
    assert.ok(listHas(parseAddressList('cloudflare', ''), '2606:4700::6810:1'));
    assert.ok(!listHas(parseAddressList('none', 'private'), '10.0.0.1'));
    assert.ok(listHas(parseAddressList('', 'private'), '10.0.0.1'));
  });

  test("by default every private address is home; a narrower list leaves Docker's proxy out", () => {
    const dflt = networkConfig({});
    assert.equal(originOf(req('172.17.0.1'), dflt).home, true);
    const narrow = networkConfig({ MANHUAREADER_HOME_NETWORKS: '192.168.1.0/24' });
    assert.equal(originOf(req('172.17.0.1'), narrow).home, false);
    assert.equal(originOf(req('192.168.1.20'), narrow).home, true);
    assert.equal(originOf(req('192.168.1.20'), networkConfig({ MANHUAREADER_HOME_NETWORKS: 'none' })).home, false);
  });

  test('the reader is the right-most address that is not a trusted proxy', () => {
    const c = networkConfig({});
    // Cloudflare in front of Caddy on the NAS: Caddy appends Cloudflare's edge, which is skipped
    assert.equal(originOf(req('10.0.0.2', { 'X-Forwarded-For': '198.51.100.4, 104.16.0.9' }), c).ip, '198.51.100.4');
    // a visitor's own made-up entries, further left, never count
    assert.equal(originOf(req('10.0.0.2', { 'X-Forwarded-For': '10.0.0.9, 1.2.3.4, 203.0.113.5' }), c).ip, '203.0.113.5');
    // a home reader through the proxy
    assert.equal(originOf(req('10.0.0.2', { 'X-Forwarded-For': '192.168.1.5' }), c).ip, '192.168.1.5');
    // cloudflared, which only says CF-Connecting-IP
    assert.equal(originOf(req('10.0.0.2', { 'CF-Connecting-IP': '198.51.100.8' }), c).ip, '198.51.100.8');
    // a proxy that isn't trusted: its own address, whatever it says
    const only = networkConfig({ MANHUAREADER_TRUSTED_PROXIES: '10.0.0.3' });
    assert.equal(originOf(req('10.0.0.2', { 'X-Forwarded-For': '198.51.100.4' }), only).ip, '10.0.0.2');
    assert.equal(originOf(req('10.0.0.3', { 'X-Forwarded-For': '198.51.100.4, 104.16.0.9' }), only).ip, '104.16.0.9');
    // through any proxy it is never home
    assert.equal(originOf(req('10.0.0.2', { 'X-Forwarded-For': '192.168.1.5' }), c).home, false);
  });
});

describe('stopping', () => {
  test('a stop lets a download under way finish, then closes the database and ends with 0', { skip: process.platform !== 'linux' }, async () => {
    const web = mkdtempSync(join(tmpdir(), 'mr-web-'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>x</title>');
    const size = 24 * 1024 * 1024;
    writeFileSync(join(web, 'big.bin'), Buffer.alloc(size, 1));
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '..', 'main.ts')], {
      env: {
        ...process.env,
        PORT: '0',
        HOST: '127.0.0.1',
        MANHUAREADER_DATA: mkdtempSync(join(tmpdir(), 'mr-data-')),
        MANHUAREADER_WEB: web,
        MANHUAREADER_METADATA: 'off',
        MANHUAREADER_SHRINK: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const exited = new Promise<number | null>((go) => child.on('exit', (code) => go(code)));
    try {
      await waitFor(() => /on port/.test(out));
      const port = await listeningPort(child.pid!);
      // a tunnel keeps connections for 90 s: the server must not be the first to close one
      const kept = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.match(kept.headers.get('keep-alive') ?? '', /timeout=120/);
      const got = await new Promise<{ bytes: number; started: () => void; done: Promise<number> }>((ready) => {
        httpGet(`http://127.0.0.1:${port}/big.bin`, (res) => {
          res.pause();
          let bytes = 0;
          const done = new Promise<number>((fin) => {
            res.on('data', (c: Buffer) => (bytes += c.length));
            res.on('end', () => fin(bytes));
            res.on('error', () => fin(bytes));
          });
          ready({ bytes, started: () => res.resume(), done });
        });
      });
      child.kill('SIGTERM');
      await new Promise((go) => setTimeout(go, 300));
      assert.equal(child.exitCode, null); // still sending
      got.started();
      assert.equal(await got.done, size);
      assert.equal(await exited, 0);
      assert.match(out, /stopping/);
    } finally {
      child.kill('SIGKILL');
    }
  });
});

async function waitFor(ok: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((go) => setTimeout(go, 25));
  }
}

/** The TCP port a process listens on (Linux: /proc/net/tcp and its open sockets). */
async function listeningPort(pid: number): Promise<number> {
  const inodes = new Set<string>();
  for (const fd of readdirSync(`/proc/${pid}/fd`)) {
    try {
      const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`));
      if (m) inodes.add(m[1]);
    } catch {
      // closed meanwhile
    }
  }
  for (const line of readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f[3] === '0A' && inodes.has(f[9])) return parseInt(f[1].split(':')[1], 16);
  }
  throw new Error('no listening socket');
}

describe('the image and the compose files', () => {
  const root = join(import.meta.dirname, '..', '..');
  test('the health check asks the port the server listens on', () => {
    const docker = readFileSync(join(root, 'Dockerfile'), 'utf8');
    assert.match(docker, /HEALTHCHECK .*\$\{PORT:-8080\}\/healthz/);
    assert.doesNotMatch(docker, /127\.0\.0\.1:8080/);
  });

  test('docker-compose.yml is hardened like the TrueNAS one', () => {
    for (const file of ['docker-compose.yml', 'deploy/truenas-compose.yaml']) {
      const text = readFileSync(join(root, file), 'utf8');
      for (const want of [/read_only: true/, /cap_drop:\s*\n\s*- ALL/, /no-new-privileges:true/, /mem_limit: /, /tmpfs:\s*\n\s*- \/tmp/]) assert.match(text, want, `${file}: ${want}`);
    }
  });
});
