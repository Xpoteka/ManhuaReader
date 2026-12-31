import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { imageSize } from '../images.ts';
import { canAvif, canRead, pageWidth, Shrinker } from '../shrink.ts';
import { crc32, deflateSync } from 'node:zlib';

import { makeLibrary, sidecar, writeJson, zip } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

/** Minimal big-endian TIFF/EXIF payload with Orientation = 6 (90° CW). */
const EXIF_ORIENTATION_6 = Buffer.from([
  0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
  0x00, 0x01,
  0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A PNG full of noise (a scan's detail): it doesn't compress, as real covers and pages don't. */
function noisy(width: number, height: number, extraChunks: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const rows = randomBytes(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...extraChunks,
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Clean digital B&W PNG (uncompressed DEFLATE so VP8L lossless beats 65% of input bytes). */
function cleanBwPng(width: number, height: number, extraChunks: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(height * stride, 255);
  for (let y = 0; y < height; y++) {
    const base = y * stride;
    rows[base] = 0;
    if (y >= 20 && y < height - 20) {
      for (let x = 20; x < width - 20; x++) {
        const border = x < 28 || x >= width - 28 || y < 28 || y >= height - 28;
        const bar = y >= 140 && y < 180 && x >= 60 && x < width - 60;
        if (border || bar) {
          rows[base + 1 + x * 3] = 0;
          rows[base + 2 + x * 3] = 0;
          rows[base + 3 + x * 3] = 0;
        }
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...extraChunks,
    pngChunk('IDAT', deflateSync(rows, { level: 0 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Minimal valid GIF89a header with the given width & height. */
function fakeGif(width: number, height: number): Buffer {
  const b = Buffer.alloc(16);
  b.write('GIF89a', 0, 'latin1');
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  b[13] = 0x3b;
  return b;
}

/** Minimal AVIF `ftyp` + `ispe` header that `imageSize()` parses. */
function fakeAvif(width: number, height: number): Buffer {
  const b = Buffer.alloc(32);
  b.writeUInt32BE(16, 0);
  b.write('ftypavif', 4, 'latin1');
  b.write('ispe', 16, 'latin1');
  b.writeUInt32BE(width, 24);
  b.writeUInt32BE(height, 28);
  return b;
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

  test('canRead / shrinker.reads match supported static formats and reject GIF/AVIF (1.52.1)', () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true, enabled: false });
    for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff']) {
      assert.equal(canRead(mime), true, mime);
      assert.equal(s.reads(mime), true, mime);
    }
    for (const mime of ['image/gif', 'image/avif', 'application/octet-stream']) {
      assert.equal(canRead(mime), false, mime);
      assert.equal(s.reads(mime), false, mime);
    }
  });

  test('non-crop thumbnailBuffer preserves raw orientation (no_rotate) on EXIF-rotated scans in both lossy and VP8L paths (1.52.1)', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    try {
      const rotatedColor = noisy(200, 400, [pngChunk('eXIf', EXIF_ORIENTATION_6)]);
      assert.deepEqual(imageSize(rotatedColor), { width: 200, height: 400 });
      const colorOut = await s.get('exif-color', 'image/png', { width: 480, quality: 82 }, () => rotatedColor, 'page');
      assert.ok(colorOut !== 'original');
      const colorBuf = readFileSync(colorOut.path);
      assert.equal(colorBuf.toString('latin1', 12, 16), 'VP8 ');
      assert.deepEqual(imageSize(colorBuf), { width: 200, height: 400 });

      const rotatedBw = cleanBwPng(200, 400, [pngChunk('eXIf', EXIF_ORIENTATION_6)]);
      assert.deepEqual(imageSize(rotatedBw), { width: 200, height: 400 });
      const bwOut = await s.get('exif-bw', 'image/png', { width: 480, quality: 82 }, () => rotatedBw, 'page');
      assert.ok(bwOut !== 'original');
      const bwBuf = readFileSync(bwOut.path);
      assert.equal(bwBuf.toString('latin1', 12, 16), 'VP8L');
      assert.deepEqual(imageSize(bwBuf), { width: 200, height: 400 });
    } finally {
      await s.close();
    }
  });
});

describe('slice form-factor & un-croppable guards (1.52.1)', () => {
  let r: Reader;
  let token: string;
  let version: string;

  before(async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-slice-guard-'));
    const seriesDir = join(lib, 'Slice Guard');
    mkdirSync(seriesDir, { recursive: true });
    writeFileSync(
      join(seriesDir, 'Chapter 1.cbz'),
      zip([
        { name: '001.png', data: noisy(400, 3600) },
        { name: '002.gif', data: fakeGif(400, 3600) },
        { name: '003.avif', data: fakeAvif(400, 3600) },
      ]),
    );
    writeJson(
      join(seriesDir, 'manhua.json'),
      sidecar({
        title: 'Slice Guard',
        scraperId: 77,
        chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 770 }],
      }),
    );
    r = await readerServer({ lib });
    token = (await twoUsers(r)).reader;
    // Open once to get version, then seed page_layouts for all 3 pages (including un-croppable GIF/AVIF)
    r.app.shrinker.enabled = false;
    const init = (await r.call('GET', '/api/chapters/770', { token })).body;
    version = init.version;
    const fakeSlices = JSON.stringify([
      { kind: 'img', y: 0, h: 1800, slice: 0, thumbhash: 'SLICE0' },
      { kind: 'img', y: 1800, h: 1800, slice: 1, thumbhash: 'SLICE1' },
    ]);
    const ins = r.app.db.prepare(
      'INSERT OR REPLACE INTO page_layouts (chapter_id, version, page_index, thumbhash, slices) VALUES (?, ?, ?, ?, ?)',
    );
    for (const idx of [0, 1, 2]) ins.run(770, version, idx, `HASH${idx}`, fakeSlices);
    r.app.shrinker.enabled = true;
  });

  after(() => r.close());

  test('strips slices in chapter metadata for un-croppable MIME types (.gif, .avif) while keeping thumbhash, and rejects slice requests with 404 no-store', async () => {
    r.app.shrinker.enabled = true;
    const ch = (await r.call('GET', '/api/chapters/770', { token })).body;
    // Croppable PNG keeps thumbhash + slices
    assert.equal(ch.pages[0].thumbhash, 'HASH0');
    assert.equal(ch.pages[0].slices?.length, 2);
    // Un-croppable GIF & AVIF keep thumbhash, omit slices
    assert.equal(ch.pages[1].thumbhash, 'HASH1');
    assert.equal(ch.pages[1].slices, undefined);
    assert.equal(ch.pages[2].thumbhash, 'HASH2');
    assert.equal(ch.pages[2].slices, undefined);

    // Stale client requesting ?slice=0 on GIF or AVIF gets 404 no-store (never whole page, never infinite 503)
    for (const idx of [1, 2]) {
      const res = await fetch(`${r.url}/api/chapters/770/pages/${idx}?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(res.status, 404, `page ${idx} slice must 404`);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/);
      assert.doesNotMatch(res.headers.get('cache-control') ?? '', /immutable/);
    }

    // Whole-page request without ?slice still serves the original GIF cleanly
    const wholeGif = await fetch(`${r.url}/api/chapters/770/pages/1?v=${version}&w=480&token=${token}`);
    assert.equal(wholeGif.status, 200);
    assert.equal(wholeGif.headers.get('content-type'), 'image/gif');
  });

  test('returns 503 Retry-After when a croppable slice is temporarily unavailable, and 404 no-store when shrinker is disabled (never whole page)', async () => {
    const origGet = r.app.shrinker.get.bind(r.app.shrinker);
    try {
      // 1) Temporary timeout / queue full (got === 'original' while shrinker.enabled && reads(mime)) -> 503 Retry-After: 1
      r.app.shrinker.enabled = true;
      r.app.shrinker.get = async () => 'original';
      const busy = await fetch(`${r.url}/api/chapters/770/pages/0?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(busy.status, 503);
      assert.equal(busy.headers.get('retry-after'), '1');
      assert.match(busy.headers.get('cache-control') ?? '', /no-store/);

      // 2) Shrunk file pruned between get() and sendFile() -> still 503, never whole page
      r.app.shrinker.get = async () => ({ path: '/nonexistent/pruned.webp', type: 'image/webp', size: 10, key: 'dead' });
      const missing = await fetch(`${r.url}/api/chapters/770/pages/0?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(missing.status, 503);
      assert.equal(missing.headers.get('retry-after'), '1');
      assert.match(missing.headers.get('cache-control') ?? '', /no-store/);

      // 3) Shrinker turns itself off mid-request (wasm-vips failed) -> 404 no-store, never whole page
      r.app.shrinker.get = async () => {
        r.app.shrinker.enabled = false;
        return 'original';
      };
      const died = await fetch(`${r.url}/api/chapters/770/pages/0?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(died.status, 404);
      assert.match(died.headers.get('cache-control') ?? '', /no-store/);

      // 4) While shrinker.enabled === false: chapter omits slices (keeps thumbhash), slice URL returns 404 no-store
      r.app.shrinker.enabled = false;
      const ch = (await r.call('GET', '/api/chapters/770', { token })).body;
      assert.equal(ch.pages[0].thumbhash, 'HASH0');
      assert.equal(ch.pages[0].slices, undefined);

      const offSlice = await fetch(`${r.url}/api/chapters/770/pages/0?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(offSlice.status, 404);
      assert.match(offSlice.headers.get('cache-control') ?? '', /no-store/);

      // Whole-page request without ?slice still works while shrinker is disabled
      const wholePng = await fetch(`${r.url}/api/chapters/770/pages/0?v=${version}&w=480&token=${token}`);
      assert.equal(wholePng.status, 200);
      assert.equal(wholePng.headers.get('content-type'), 'image/png');
    } finally {
      r.app.shrinker.get = origGet;
      r.app.shrinker.enabled = true;
    }
  });
});
