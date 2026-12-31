import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { imageSize } from '../images.ts';
import { canAvif, pageWidth, Shrinker } from '../shrink.ts';
import { crc32, deflateSync } from 'node:zlib';

import { makeLibrary } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

/** A PNG full of noise (a scan's detail): it doesn't compress, as real covers and pages don't. */
function noisy(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const rows = randomBytes(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

describe('smaller copies of covers and pages (1.25.0)', () => {
  let r: Reader;
  let token: string;
  before(async () => {
    const lib = makeLibrary();
    // Tower of Tests' cover.png, as big and detailed as a real one
    for (const e of readdirSync(lib, { recursive: true, withFileTypes: true }))
      if (e.isFile() && e.name === 'cover.png') writeFileSync(join(e.parentPath, e.name), noisy(600, 900));
    r = await readerServer({ lib });
    token = (await twoUsers(r)).reader;
  });
  after(() => r.close());

  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${r.url}${path}${path.includes('?') ? '&' : '?'}token=${token}`, { headers });

  test('a cover in three sizes, each as wide as asked at most, kept for the next time', async () => {
    const whole = await get('/api/series/3/cover');
    const wholeBytes = Buffer.from(await whole.arrayBuffer());
    for (const [size, width] of [['s', 100], ['m', 230]] as const) {
      const res = await get(`/api/series/3/cover?size=${size}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/webp');
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.ok(bytes.length < wholeBytes.length, `${size}: ${bytes.length} < ${wholeBytes.length}`);
      assert.equal(imageSize(bytes)?.width, width);
      const etag = res.headers.get('etag')!;
      assert.equal((await get(`/api/series/3/cover?size=${size}`, { 'If-None-Match': etag })).status, 304);
    }
    const l = await get('/api/series/3/cover?size=l');
    assert.equal(imageSize(Buffer.from(await l.arrayBuffer()))?.width, 480);
  });

  test('a cover no copy would make smaller goes as it is', async () => {
    // series 2 has no cover file: its first page, a plain grey picture a few hundred bytes big
    const res = await get('/api/series/2/cover?size=s');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
  });

  test('a page: lite and narrower on request, as it is without', async () => {
    const plain = await get('/api/chapters/30/pages/0?v=x');
    assert.equal(plain.headers.get('content-type'), 'image/png');
    const lite = await get('/api/chapters/30/pages/0?v=x&lite=1&w=720');
    assert.equal(lite.status, 200);
    assert.match(lite.headers.get('content-type')!, /^image\/(webp|png)$/);
    assert.equal((await get('/api/chapters/30/pages/99?v=x&lite=1')).status, 404);
    assert.equal((await fetch(`${r.url}/api/chapters/30/pages/0?lite=1`)).status, 401);
  });

  test('page widths come in a few steps', () => {
    assert.equal(pageWidth(390), 480);
    assert.equal(pageWidth(1170), 1440);
    assert.equal(pageWidth(5000), 1440);
  });
});

describe('Shrinker', () => {
  test('the pages looked at go before those loaded ahead, and those before the ones made ahead', async () => {
    const order: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const s = new Shrinker({
      dataDir: dir(),
      quiet: true,
      convert: async (_d, want) => {
        await gate;
        order.push(want.width);
        return new Uint8Array(10);
      },
    });
    const w = (width: number) => ({ width, quality: 80 });
    // the first one starts at once (and holds the line); then: made ahead, loaded ahead, looked at
    const first = s.get('a', 'image/png', w(1), () => big, 'page');
    s.ahead('b', 'image/png', w(2), () => big);
    const soon = s.get('c', 'image/png', w(3), () => big, 'page', true);
    const now = s.get('d', 'image/png', w(4), () => big, 'page');
    release();
    await Promise.all([first, soon, now]);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(order, [1, 4, 3, 2]);
  });

  test('AVIF copies are made once nobody asks for pages any more, and do not hold up the others', async () => {
    const order: string[] = [];
    const s = new Shrinker({
      dataDir: dir(),
      quiet: true,
      quietMs: 200,
      convert: async (_d, want) => {
        order.push(`${want.format ?? 'webp'}${want.width}`);
        return new Uint8Array(10);
      },
    });
    s.asked();
    s.ahead('a', 'image/png', { width: 1, quality: 80, format: 'avif' }, () => big);
    s.ahead('b', 'image/png', { width: 2, quality: 80 }, () => big);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(order, ['webp2']);
    s.asked(); // the next page: quiet starts again
    await s.get('c', 'image/png', { width: 3, quality: 80 }, () => big, 'page');
    await new Promise((r) => setTimeout(r, 130));
    assert.deepEqual(order, ['webp2', 'webp3']);
    await new Promise((r) => setTimeout(r, 250));
    assert.deepEqual(order, ['webp2', 'webp3', 'avif1']);
    await s.close();
  });

  const big = noisy(600, 900);
  const dir = () => mkdtempSync(join(tmpdir(), 'mr-shrink-'));

  test('without wasm-vips every picture goes as it is', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true, convert: () => Promise.reject(new Error('wasm-vips could not be loaded: no')) });
    assert.equal(await s.get('a', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
    assert.equal(s.enabled, false);
  });

  test('types it does not read go as they are, without loading anything', async () => {
    let loaded = false;
    const s = new Shrinker({ dataDir: dir(), quiet: true, convert: () => ((loaded = true), Promise.reject(new Error('no'))) });
    assert.equal(await s.get('a', 'image/gif', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
    assert.equal(loaded, false);
  });

  test('made once, however many ask at the same time', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    let reads = 0;
    const read = () => (reads++, big);
    const all = await Promise.all([1, 2, 3].map(() => s.get('b', 'image/png', { width: 100, quality: 80 }, read, 'page')));
    assert.equal(reads, 1);
    for (const got of all) assert.notEqual(got, 'original');
    assert.equal(s.made, 1);
    // and found on the disk afterwards, without reading the picture
    assert.notEqual(await s.get('b', 'image/png', { width: 100, quality: 80 }, read, 'page'), 'original');
    assert.equal(reads, 1);
    await s.close();
  });

  test('canAvif allows regular pages and slices but guards oversized un-sliced mega-strips', () => {
    assert.equal(canAvif(1440, 2100, 1440), true);
    assert.equal(canAvif(1080, 15000, 1080, { y: 3000, h: 1500 }), true);
    assert.equal(canAvif(1080, 15000, 1080), false);
    assert.equal(canAvif(1440, 20000, 1440), false);
    assert.equal(canAvif(null, null, 1080), true);
  });

  test('isolated child worker shuts down on idle and reuses a single process across codec switches', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true, idleMs: 150 });
    try {
      assert.equal(s.workerState(), null);
      const webp = await s.get('idle-1', 'image/png', { width: 200, quality: 80 }, () => big, 'page');
      assert.notEqual(webp, 'original');
      const fast = s.workerState();
      assert.ok(fast && fast.mode === 'fast' && typeof fast.pid === 'number' && fast.rss > 0);

      // Switching to AVIF reaps the fast child first and runs a single heif child
      const avif = await s.get('idle-2', 'image/png', { width: 200, quality: 75, format: 'avif' }, () => big, 'page', true);
      assert.ok(avif !== 'original' && avif.type === 'image/avif');
      const heif = s.workerState();
      assert.ok(heif && heif.mode === 'heif' && heif.pid !== fast.pid);

      // Urgent WebP reuses the already-warm heif child without respawning
      const webp2 = await s.get('idle-3', 'image/png', { width: 200, quality: 80 }, () => big, 'page');
      assert.ok(webp2 !== 'original' && webp2.type === 'image/webp');
      assert.equal(s.workerState()?.pid, heif.pid);

      // After idle timeout, the child exits so idle image-worker RAM drops to 0 MB
      const end = Date.now() + 3_000;
      while (s.workerState() !== null && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
      assert.equal(s.workerState(), null);

      // Next job transparently spawns a fresh fast child
      const afterIdle = await s.get('idle-4', 'image/png', { width: 200, quality: 80 }, () => big, 'page');
      assert.notEqual(afterIdle, 'original');
      assert.equal(s.workerState()?.mode, 'fast');
    } finally {
      await s.close();
      assert.equal(s.workerState(), null);
    }
  });
});
