import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';

import { openDb } from '../db.ts';
import { imageSize } from '../images.ts';
import {
  canAvif,
  canRead,
  canWebp,
  type Convert,
  IDLE_EXT_GAP_MS,
  IDLE_GAP_MS,
  MAX_BATCH_PIXELS,
  MAX_BOOT_FAILURES,
  MAX_CHILD_RSS,
  pageWidth,
  QUIET_MS,
  shouldStreamBatch,
  Shrinker,
  WAIT_MS,
  WEBP_MAX_DIM,
} from '../shrink.ts';
import { parsePackHeader } from '../pack.ts';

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

  test('WAIT_MS and QUIET_MS defaults give live crops 12 s and quiet AVIF 90 s (1.52.1)', async () => {
    assert.equal(WAIT_MS.cover, 1_500);
    assert.equal(WAIT_MS.page, 4_000);
    assert.equal(WAIT_MS.crop, 12_000);
    assert.equal(QUIET_MS, 90_000);

    const s = new Shrinker({
      dataDir: dir(),
      quiet: true,
      waitMs: { cover: 25, page: 40, crop: 250 },
      convert: async () => {
        await new Promise((r) => setTimeout(r, 90));
        return new Uint8Array(10);
      },
    });
    try {
      // Non-crop page times out at waitMs.page (40 ms) and falls back to 'original'
      const pageRes = await s.get('slow-page', 'image/png', { width: 480, quality: 82 }, () => big, 'page');
      assert.equal(pageRes, 'original');
      // Wait for that background convert to finish so the queue is clear
      await new Promise((r) => setTimeout(r, 80));
      // Live crop waits up to waitMs.crop (250 ms) and succeeds at 90 ms instead of bouncing early
      const cropRes = await s.get('slow-crop', 'image/png', { width: 480, quality: 82, crop: { y: 0, h: 400 } }, () => big, 'page');
      assert.notEqual(cropRes, 'original');
    } finally {
      await s.close();
    }
  });

  test('recovers from transient worker crashes and only disables after consecutive boot failures (1.52.1)', async () => {
    assert.equal(MAX_BOOT_FAILURES, 3);
    let mode: 'crash' | 'corrupt' | 'boot' | 'ok' = 'crash';
    const s = new Shrinker({
      dataDir: dir(),
      quiet: true,
      convert: async () => {
        if (mode === 'crash') throw new Error('image worker exited (SIGKILL)');
        if (mode === 'corrupt') throw new Error('wasm-vips: corrupt image header');
        if (mode === 'boot') throw new Error('wasm-vips could not be loaded: no');
        return new Uint8Array(10);
      },
    });
    try {
      // Transient OOM/SIGKILL crashes never disable Shrinker
      for (let i = 0; i < 4; i++) {
        assert.equal(await s.get(`crash-${i}`, 'image/png', { width: 100, quality: 80 }, () => big, 'page'), 'original');
        assert.equal(s.enabled, true);
      }
      // Single bad image whose message starts with 'wasm-vips' never disables Shrinker
      mode = 'corrupt';
      for (let i = 0; i < 4; i++) {
        assert.equal(await s.get(`corrupt-${i}`, 'image/png', { width: 100, quality: 80 }, () => big, 'page'), 'original');
        assert.equal(s.enabled, true);
      }
      // Extended codec (AVIF) boot failures never disable Shrinker
      mode = 'boot';
      for (let i = 0; i < 4; i++) {
        assert.equal(await s.get(`avif-boot-${i}`, 'image/png', { width: 100, quality: 80, format: 'avif' }, () => big, 'page'), 'original');
        assert.equal(s.enabled, true);
      }
      // 2 consecutive fast boot failures leave Shrinker enabled, and a success resets the counter
      assert.equal(await s.get('boot-1', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(await s.get('boot-2', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(s.enabled, true);

      mode = 'ok';
      assert.notEqual(await s.get('recover', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(s.enabled, true);

      // 3 consecutive fast boot failures disable Shrinker
      mode = 'boot';
      assert.equal(await s.get('boot-3', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(s.enabled, true);
      assert.equal(await s.get('boot-4', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(s.enabled, true);
      assert.equal(await s.get('boot-5', 'image/png', { width: 100, quality: 80 }, () => big, 'cover'), 'original');
      assert.equal(s.enabled, false);
    } finally {
      await s.close();
    }
  });

  test('accepts async source closures in get, ahead, batch, and analyze (1.52.1)', async () => {
    const convert: Convert = async () => new Uint8Array(12);
    convert.analyze = async () => ({ thumbhash: 'ASYNC_HASH', slices: null });
    const s = new Shrinker({ dataDir: dir(), quiet: true, convert });
    try {
      const asyncBig = async () => {
        await new Promise((r) => setTimeout(r, 5));
        return big;
      };
      const asyncNull = async () => null;
      const got = await s.get('async-1', 'image/png', { width: 480, quality: 82 }, asyncBig, 'page');
      assert.notEqual(got, 'original');
      assert.equal(await s.get('async-null', 'image/png', { width: 480, quality: 82 }, asyncNull, 'page'), 'original');

      const layout = await s.analyze('async-layout', 'image/png', asyncBig);
      assert.deepEqual(layout, { thumbhash: 'ASYNC_HASH', slices: null });

      const crops = [
        { y: 0, h: 100 },
        { y: 100, h: 200 },
      ];
      const batchGot = await s.get('async-batch', 'image/png', { width: 480, quality: 82, crop: crops[0] }, asyncBig, 'page', false, crops);
      assert.notEqual(batchGot, 'original');
      assert.notEqual(s.find('async-batch', { width: 480, quality: 82, crop: crops[1] }), null);

      s.ahead('async-ahead', 'image/png', { width: 480, quality: 82 }, asyncBig);
      await new Promise((r) => setTimeout(r, 60));
      assert.notEqual(s.find('async-ahead', { width: 480, quality: 82 }), null);
    } finally {
      await s.close();
    }
  });

  test('deduplicates concurrent sibling slice requests into a single batch job and promotes idle batches (1.52.1)', async () => {
    let batchCalls = 0;
    let reads = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const convert: Convert = async () => {
      await gate;
      return new Uint8Array(10);
    };
    convert.batch = async (_data, _want, crops) => {
      batchCalls++;
      await gate;
      // Distinct sizes so each slice maps cleanly back to its own crop
      return crops.map((c) => new Uint8Array(c.h / 10));
    };
    const s = new Shrinker({ dataDir: dir(), quiet: true, convert });
    try {
      const crops = [
        { y: 0, h: 1000 },
        { y: 1000, h: 1500 },
        { y: 2500, h: 1200 },
      ];
      const read = async () => {
        reads++;
        return big;
      };
      const reqs = crops.map((crop) => s.get('dedup-page', 'image/png', { width: 480, quality: 82, crop }, read, 'page', false, crops));
      release();
      const results = await Promise.all(reqs);
      assert.equal(reads, 1);
      assert.equal(batchCalls, 1);
      assert.equal(s.made, 3);
      for (let i = 0; i < crops.length; i++) {
        const res = results[i];
        assert.ok(res !== 'original');
        assert.equal(res.size, crops[i].h / 10);
      }

      // Priority promotion: idle batch queued behind an active job jumps ahead of another idle job when live slice joins
      const order: string[] = [];
      let release2!: () => void;
      const gate2 = new Promise<void>((r) => (release2 = r));
      let promoBatchCalls = 0;
      const convert2: Convert = async (_d, want) => {
        await gate2;
        order.push(`single-${want.width}`);
        return new Uint8Array(10);
      };
      convert2.batch = async (_d, want, batchCrops) => {
        promoBatchCalls++;
        order.push(`batch-${want.width}`);
        return batchCrops.map(() => new Uint8Array(15));
      };
      const s2 = new Shrinker({ dataDir: dir(), quiet: true, convert: convert2 });
      try {
        const hold = s2.get('hold', 'image/png', { width: 100, quality: 80 }, () => big, 'page');
        s2.ahead('other-idle', 'image/png', { width: 200, quality: 80 }, () => big);
        s2.ahead('promo-page', 'image/png', { width: 300, quality: 80, crop: crops[0] }, () => big, crops);
        // Live request joins slice 2 of the queued idle batch and promotes it ahead of 'other-idle'
        const liveSlice = s2.get('promo-page', 'image/png', { width: 300, quality: 80, crop: crops[2] }, () => big, 'page', false, crops);
        release2();
        const [holdRes, liveRes] = await Promise.all([hold, liveSlice]);
        assert.notEqual(holdRes, 'original');
        assert.notEqual(liveRes, 'original');
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(promoBatchCalls, 1);
        assert.deepEqual(order, ['single-100', 'batch-300', 'single-200']);
      } finally {
        await s2.close();
      }
    } finally {
      await s.close();
    }
  });

  test('batches WebP slices in 1 decode, queues AVIF/JXL slices individually so live WebP preempts & waitForQuiet pauses remaining idle slices (1.52.1)', async () => {
    const crops = [
      { y: 0, h: 1000 },
      { y: 1000, h: 1200 },
      { y: 2200, h: 1100 },
    ];
    const events: string[] = [];
    let webpBatchCalls = 0;
    let extBatchCalls = 0;
    let webpSingleCalls = 0;
    let avifSingleCalls = 0;
    let releaseAvif0!: () => void;
    let avif0Started!: () => void;
    let avif0Failed!: (err: Error) => void;
    const avif0Gate = new Promise<void>((r) => (releaseAvif0 = r));
    const avif0Ready = new Promise<void>((resolve, reject) => {
      avif0Started = resolve;
      avif0Failed = reject;
    });

    const convert: Convert = async (_data, want) => {
      const fmt = want.format ?? 'webp';
      if (fmt === 'webp') {
        webpSingleCalls++;
        events.push(`webp-single:${want.crop?.y ?? 'full'}`);
        return new Uint8Array(12);
      }
      avifSingleCalls++;
      const tag = `${fmt}:${want.crop?.y ?? 'full'}`;
      events.push(tag);
      if (fmt === 'avif' && want.crop?.y === 0) {
        avif0Started();
        await avif0Gate;
      }
      return { out: new Uint8Array(10 + (want.crop?.h ?? 0) / 100), type: fmt === 'jxl' ? 'image/jxl' : 'image/avif' };
    };
    convert.batch = async (_data, want, batchCrops) => {
      const fmt = want.format ?? 'webp';
      if (fmt === 'webp') {
        webpBatchCalls++;
        events.push(`webp-batch:${batchCrops.length}`);
      } else {
        extBatchCalls++;
        events.push(`${fmt}-batch:${batchCrops.length}`);
        avif0Failed(new Error(`unexpected convertBatch for ${fmt}`));
      }
      return batchCrops.map((c) => new Uint8Array(10 + c.h / 100));
    };

    const s = new Shrinker({ dataDir: dir(), quiet: true, quietMs: 250, convert });
    try {
      // 1) WebP get() and ahead() with multiple sibling crops STILL dispatch a single convertBatch job (1 decode each)
      let getReads = 0;
      const webpGet = await s.get('webp-get', 'image/png', { width: 480, quality: 82, crop: crops[0] }, () => (getReads++, big), 'page', false, crops);
      assert.notEqual(webpGet, 'original');
      assert.equal(getReads, 1);
      assert.equal(webpBatchCalls, 1);
      assert.equal(webpSingleCalls, 0);
      for (const crop of crops) assert.notEqual(s.find('webp-get', { width: 480, quality: 82, crop }), null);

      let aheadReads = 0;
      s.ahead('webp-ahead', 'image/png', { width: 480, quality: 82, crop: crops[0] }, () => (aheadReads++, big), crops);
      const aheadDeadline = Date.now() + 1_000;
      while (Date.now() < aheadDeadline && !s.find('webp-ahead', { width: 480, quality: 82, crop: crops[2] })) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(aheadReads, 1);
      assert.equal(webpBatchCalls, 2);
      assert.equal(webpSingleCalls, 0);
      for (const crop of crops) assert.notEqual(s.find('webp-ahead', { width: 480, quality: 82, crop }), null);

      // 2) AVIF ahead() with multiple sibling crops dispatches individual convert jobs (never convertBatch);
      //    a live WebP page arriving while AVIF slice 0 is running preempts slices 1..2 immediately,
      //    and waitForQuiet() defers slices 1..2 until quietMs elapses!
      events.length = 0;
      s.ahead('avif-bg', 'image/png', { width: 480, quality: 82, crop: crops[0], format: 'avif' }, () => big, crops);
      // Calling ahead() again with the same crops deduplicates cleanly (no duplicate AVIF jobs)
      s.ahead('avif-bg', 'image/png', { width: 480, quality: 82, crop: crops[0], format: 'avif' }, () => big, crops);
      await avif0Ready;
      assert.equal(extBatchCalls, 0);

      // While AVIF slice 0 is running, a live WebP page request arrives
      s.asked();
      const liveCrops = [
        { y: 0, h: 900 },
        { y: 900, h: 900 },
      ];
      const liveReq = s.get('live-webp', 'image/png', { width: 480, quality: 82, crop: liveCrops[0] }, () => big, 'page', false, liveCrops);
      releaseAvif0();
      const liveRes = await liveReq;
      assert.notEqual(liveRes, 'original');

      // Live WebP batch preempted immediately after AVIF slice 0, and remaining idle AVIF slices stay paused during quietMs
      assert.deepEqual(events, ['avif:0', 'webp-batch:2']);
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(events, ['avif:0', 'webp-batch:2'], 'waitForQuiet() must keep remaining idle AVIF slices paused while reading');

      // Once quietMs (250 ms) elapses, remaining AVIF slices 1 and 2 finish individually
      const quietDeadline = Date.now() + 1_000;
      while (Date.now() < quietDeadline && events.length < 4) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.deepEqual(events, ['avif:0', 'webp-batch:2', 'avif:1000', 'avif:2200']);
      assert.equal(extBatchCalls, 0);
      assert.equal(avifSingleCalls, 3);
      for (const crop of crops) {
        const cached = s.find('avif-bg', { width: 480, quality: 82, crop, format: 'avif' });
        assert.ok(cached && cached !== 'original', `AVIF crop y=${crop.y} should be cached`);
      }

      // 3) Explicit get() with AVIF/JXL + siblings also avoids convertBatch, returns requested slice's promise,
      //    and keeps non-requested siblings at idle rank (paused by waitForQuiet) while promoting a requested sibling
      events.length = 0;
      s.asked();
      const avifMid = await s.get('avif-explicit', 'image/png', { width: 480, quality: 82, crop: crops[1], format: 'avif' }, () => big, 'page', true, crops);
      assert.ok(avifMid !== 'original' && avifMid.size === 10 + crops[1].h / 100);
      assert.equal(extBatchCalls, 0);
      assert.deepEqual(events, ['avif:1000'], 'only the requested explicit AVIF slice runs while reading; siblings stay idle');

      // Requesting sibling slice 2 promotes ONLY slice 2 out of the idle queue (slice 0 stays paused!)
      const avifBot = await s.get('avif-explicit', 'image/png', { width: 480, quality: 82, crop: crops[2], format: 'avif' }, () => big, 'page', true, crops);
      assert.ok(avifBot !== 'original' && avifBot.size === 10 + crops[2].h / 100);
      assert.deepEqual(events, ['avif:1000', 'avif:2200']);

      // JXL also runs per-slice without convertBatch
      const jxlTop = await s.get('jxl-explicit', 'image/png', { width: 480, quality: 82, crop: crops[0], format: 'jxl' }, () => big, 'page', true, crops);
      assert.ok(jxlTop !== 'original' && jxlTop.type === 'image/jxl');
      assert.equal(extBatchCalls, 0);
    } finally {
      await s.close();
    }
  });

  test('batch-slices tall PNG and WebP strips in one real wasm-vips pass and caches all sibling slices (1.52.1)', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    try {
      const tallPng = noisy(400, 4500);
      const crops = [
        { y: 0, h: 1200 },
        { y: 1200, h: 1800 },
        { y: 3000, h: 1500 },
      ];
      let pngReads = 0;
      const readPng = async () => {
        pngReads++;
        return tallPng;
      };
      // Request middle slice (slice 1) with all siblings -> single decode caches all 3 slices
      const mid = await s.get('tall-png', 'image/png', { width: 480, quality: 82, crop: crops[1] }, readPng, 'page', false, crops);
      assert.ok(mid !== 'original' && mid.type === 'image/webp');
      assert.equal(pngReads, 1);
      assert.equal(s.made, 3);
      assert.deepEqual(imageSize(readFileSync(mid.path)), { width: 400, height: 1800 });

      // Sibling slices 0 and 2 are instant disk hits with exact dimensions (no second read)
      const top = await s.get('tall-png', 'image/png', { width: 480, quality: 82, crop: crops[0] }, readPng, 'page', false, crops);
      const bot = await s.get('tall-png', 'image/png', { width: 480, quality: 82, crop: crops[2] }, readPng, 'page', false, crops);
      assert.equal(pngReads, 1);
      assert.ok(top !== 'original' && bot !== 'original');
      assert.deepEqual(imageSize(readFileSync(top.path)), { width: 400, height: 1200 });
      assert.deepEqual(imageSize(readFileSync(bot.path)), { width: 400, height: 1500 });

      // Also test downscaling during batch-slice (400 -> 200 wide)
      let scaledReads = 0;
      const scaled = await s.get('tall-png', 'image/png', { width: 200, quality: 82, crop: crops[2] }, async () => (scaledReads++, tallPng), 'page', false, crops);
      assert.ok(scaled !== 'original');
      assert.equal(scaledReads, 1);
      assert.deepEqual(imageSize(readFileSync(scaled.path)), { width: 200, height: 750 });
      const scaledTop = s.find('tall-png', { width: 200, quality: 82, crop: crops[0] });
      assert.ok(scaledTop && scaledTop !== 'original');
      assert.deepEqual(imageSize(readFileSync(scaledTop.path)), { width: 200, height: 600 });

      // Also test real WebP source strip (sequential path)
      const fullWebp = await s.get('tall-webp-src', 'image/png', { width: 480, quality: 82 }, () => tallPng, 'page');
      assert.ok(fullWebp !== 'original');
      const tallWebp = readFileSync(fullWebp.path);
      let webpReads = 0;
      const wMid = await s.get('tall-webp', 'image/webp', { width: 480, quality: 82, crop: crops[1] }, async () => (webpReads++, tallWebp), 'page', false, crops);
      assert.ok(wMid !== 'original');
      assert.equal(webpReads, 1);
      assert.deepEqual(imageSize(readFileSync(wMid.path)), { width: 400, height: 1800 });
      const wTop = s.find('tall-webp', { width: 480, quality: 82, crop: crops[0] });
      const wBot = s.find('tall-webp', { width: 480, quality: 82, crop: crops[2] });
      assert.ok(wTop && wTop !== 'original' && wBot && wBot !== 'original');
      assert.deepEqual(imageSize(readFileSync(wTop.path)), { width: 400, height: 1200 });
      assert.deepEqual(imageSize(readFileSync(wBot.path)), { width: 400, height: 1500 });
    } finally {
      await s.close();
    }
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

  test('canWebp and WEBP_MAX_DIM guard >16,383 px outputs while allowing downscaled strips that fit (1.52.2)', () => {
    assert.equal(WEBP_MAX_DIM, 16_383);
    assert.equal(canWebp(800, 16_383, 1080), true);
    assert.equal(canWebp(800, 16_384, 1080), false);
    // 1600x20000 downscaled to 1080 wide -> 1080x13500 (fits WebP)
    assert.equal(canWebp(1600, 20_000, 1080), true);
    // 1600x25000 downscaled to 1080 wide -> 1080x16875 (exceeds WebP)
    assert.equal(canWebp(1600, 25_000, 1080), false);
    assert.equal(canWebp(20_000, 1000, 0), false);
    assert.equal(canWebp(null, null, 1080), true);
  });

  test('shrinkworker skips >16,383 px non-crop WebP cleanly as original with zero error logs (1.52.2)', async () => {
    // Fast tiny-compressed PNGs exceeding WebP's 16,383 px height limit:
    // 1) Color strip 32x16500
    // 2) Wide strip 300x16500 (> MAX_AVIF_PIXELS so AVIF downgrades to WebP and also skips cleanly)
    const makeFlatPng = (w: number, h: number, rgb: [number, number, number]) => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 2;
      const stride = w * 3 + 1;
      const row = Buffer.alloc(stride);
      row[0] = 0;
      for (let x = 0; x < w; x++) {
        row[1 + x * 3] = rgb[0];
        row[2 + x * 3] = rgb[1];
        row[3 + x * 3] = rgb[2];
      }
      const rows = Buffer.allocUnsafe(h * stride);
      for (let y = 0; y < h; y++) row.copy(rows, y * stride);
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', deflateSync(rows)),
        pngChunk('IEND', Buffer.alloc(0)),
      ]);
    };
    const giantColor = makeFlatPng(32, 16_500, [200, 100, 50]);
    const giantBw = makeFlatPng(32, 16_500, [255, 255, 255]);
    const giantAvifDowngrade = makeFlatPng(300, 16_500, [180, 90, 60]);

    const errors: string[] = [];
    const origErr = console.error;
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '));
    const s = new Shrinker({ dataDir: dir(), quiet: false });
    try {
      const resColor = await s.get('giant-color', 'image/png', { width: 480, quality: 82 }, () => giantColor, 'page');
      assert.equal(resColor, 'original');
      assert.equal(s.find('giant-color', { width: 480, quality: 82 }), null, 'must not write .same or empty .webp');

      const resBw = await s.get('giant-bw', 'image/png', { width: 480, quality: 82 }, () => giantBw, 'page');
      assert.equal(resBw, 'original');

      const resAvif = await s.get('giant-avif', 'image/png', { width: 480, quality: 82, format: 'avif' }, () => giantAvifDowngrade, 'page', true);
      assert.equal(resAvif, 'original');

      assert.deepEqual(errors, [], `expected zero console.error logs, got: ${errors.join('; ')}`);
    } finally {
      console.error = origErr;
      await s.close();
    }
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

  test('shouldStreamBatch and giant-strip (>12 MP) makeBatch stream-crop slices cleanly with exact geometry and content (1.52.2)', async () => {
    assert.equal(MAX_BATCH_PIXELS, 12_000_000);
    assert.equal(shouldStreamBatch(800, 9_000, 4, false), false, '7.2 MP stays single-decode');
    assert.equal(shouldStreamBatch(800, 15_000, 4, false), false, 'exact 12.0 MP stays single-decode');
    assert.equal(shouldStreamBatch(800, 15_001, 4, false), true, '>12 MP multi-crop non-WebP streams');
    assert.equal(shouldStreamBatch(800, 20_000, 4, false), true, '16 MP streams');
    assert.equal(shouldStreamBatch(800, 20_000, 1, false), false, 'single crop already streams');
    assert.equal(shouldStreamBatch(800, 20_000, 4, true), false, 'WebP already uses sequential access');

    // Build a realistic ~2 MB 800x16000 (12.8 MP > MAX_BATCH_PIXELS) PNG with alternating solid and detailed bands.
    // Using an 8-row (~19 KB) high-contrast repeating art pattern stays inside DEFLATE's 32 KB window so
    // the compressed PNG matches a real webtoon strip (~1–2 MB) while its WebP slices remain detailed.
    const w = 800;
    const h = 16_000;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2; // RGB
    const stride = w * 3 + 1;
    const solidRow = Buffer.alloc(stride);
    solidRow[0] = 0;
    for (let x = 0; x < w; x++) {
      solidRow[1 + x * 3] = 30;
      solidRow[2 + x * 3] = 60;
      solidRow[3 + x * 3] = 90;
    }
    const artRows = Array.from({ length: 8 }, () => {
      const r = randomBytes(stride);
      r[0] = 0;
      return r;
    });
    const rows = Buffer.allocUnsafe(h * stride);
    for (let y = 0; y < h; y++) {
      // Slice 0 [0..4000): solid, Slice 1 [4000..8000): detailed, Slice 2 [8000..12000): solid, Slice 3 [12000..16000): detailed
      const src = y < 4000 || (y >= 8000 && y < 12000) ? solidRow : artRows[y & 7];
      src.copy(rows, y * stride);
    }
    const giantPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', deflateSync(rows, { level: 1 })),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);

    const crops = [
      { y: 0, h: 4_000 },
      { y: 4_000, h: 4_000 },
      { y: 8_000, h: 4_000 },
      { y: 12_000, h: 4_000 },
    ];
    let reads = 0;
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    try {
      // Request out-of-order slice 1 with all 4 siblings -> triggers giant-strip streaming path inside makeBatch()
      const s1 = await s.get('giant-batch', 'image/png', { width: 480, quality: 82, crop: crops[1] }, () => (reads++, giantPng), 'page', false, crops);
      assert.equal(reads, 1);
      assert.ok(s1 !== 'original' && s1.type === 'image/webp');
      assert.deepEqual(imageSize(readFileSync(s1.path)), { width: 480, height: 2_400 });

      const all = crops.map((crop) => s.find('giant-batch', { width: 480, quality: 82, crop }));
      for (let i = 0; i < all.length; i++) {
        const res = all[i];
        assert.ok(res && res !== 'original', `slice ${i} must be cached`);
        assert.deepEqual(imageSize(readFileSync(res.path)), { width: 480, height: 2_400 });
      }
      // Solid bands (slices 0 & 2) must compress vastly smaller than noisy bands (slices 1 & 3) -> proves exact vertical mapping
      assert.ok((all[0] as Exclude<(typeof all)[0], null | 'original'>).size < 10_000, 'solid slice 0 should be tiny');
      assert.ok((all[2] as Exclude<(typeof all)[2], null | 'original'>).size < 10_000, 'solid slice 2 should be tiny');
      assert.ok((all[1] as Exclude<(typeof all)[1], null | 'original'>).size > 25_000, 'noisy slice 1 should be detailed');
      assert.ok((all[3] as Exclude<(typeof all)[3], null | 'original'>).size > 25_000, 'noisy slice 3 should be detailed');

      const st = s.workerState();
      assert.ok(st && st.rss < MAX_CHILD_RSS.fast, `giant stream batch child RSS (${st?.rss}) must stay under MAX_CHILD_RSS.fast (${MAX_CHILD_RSS.fast})`);
    } finally {
      await s.close();
    }
  });

  test('real heif AVIF encode caps threads and stays under MAX_CHILD_RSS.ext without respawning after 1 encode (1.52.2)', async () => {
    const page1 = noisy(1080, 1500);
    const page2 = noisy(1080, 1500);
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    try {
      const avif1 = await s.get('avif-cap-1', 'image/png', { width: 1080, quality: 75, format: 'avif' }, () => page1, 'page', true);
      assert.ok(avif1 !== 'original' && avif1.type === 'image/avif');
      const st1 = s.workerState();
      assert.ok(st1 && st1.mode === 'heif' && typeof st1.pid === 'number', 'heif child must stay alive after 1st encode (no respawn thrash)');
      assert.equal(st1.jobsDone, 1);
      assert.ok(st1.rss < MAX_CHILD_RSS.ext, `1st AVIF encode RSS (${Math.round(st1.rss / 1048576)} MB) must stay under MAX_CHILD_RSS.ext (${Math.round(MAX_CHILD_RSS.ext / 1048576)} MB)`);

      // Inspect OS thread breakdown of the live forked heif worker on Linux
      if (process.platform === 'linux') {
        const tids = readdirSync(`/proc/${st1.pid}/task`);
        const comms = tids.map((tid) => readFileSync(`/proc/${st1.pid}/task/${tid}/comm`, 'utf8').trim());
        const v8Workers = comms.filter((c) => c === 'node-V8Worker').length;
        const emPthreads = comms.filter((c) => c === 'em-pthread').length;
        assert.ok(v8Workers <= 1, `expected <= 1 node-V8Worker thread, got ${v8Workers} (${comms.join(',')})`);
        assert.ok(emPthreads <= 3, `expected <= 3 em-pthread threads, got ${emPthreads} (${comms.join(',')})`);
        assert.ok(tids.length <= 8, `expected <= 8 total OS threads, got ${tids.length} (${comms.join(',')})`);
      }

      // Second realistic AVIF encode reuses the same warm heif child without cycling kill/respawn
      const avif2 = await s.get('avif-cap-2', 'image/png', { width: 1080, quality: 75, format: 'avif' }, () => page2, 'page', true);
      assert.ok(avif2 !== 'original' && avif2.type === 'image/avif');
      const st2 = s.workerState();
      assert.ok(st2 && st2.pid === st1.pid, `expected 2nd AVIF encode to reuse pid ${st1.pid}, got ${st2?.pid}`);
      assert.equal(st2.jobsDone, 2);
      assert.ok(st2.rss < MAX_CHILD_RSS.ext, `2nd AVIF encode RSS (${Math.round(st2.rss / 1048576)} MB) must stay under MAX_CHILD_RSS.ext`);
    } finally {
      await s.close();
    }
  });

  test('throttles consecutive idle ext (AVIF) jobs with IDLE_EXT_GAP_MS while waking immediately for live requests (1.52.2)', async () => {
    assert.equal(IDLE_GAP_MS, 30);
    assert.equal(IDLE_EXT_GAP_MS, 250);

    // 1) Consecutive idle AVIF jobs pause for idleExtGapMs, while idle WebP jobs pause only for idleGapMs
    const times: { tag: string; at: number }[] = [];
    const s = new Shrinker({
      dataDir: dir(),
      quiet: true,
      quietMs: 0,
      idleGapMs: 10,
      idleExtGapMs: 140,
      convert: async (_d, want) => {
        times.push({ tag: `${want.format ?? 'webp'}:${want.width}`, at: Date.now() });
        return { out: new Uint8Array(12), type: want.format === 'avif' ? 'image/avif' : 'image/webp' };
      },
    });
    try {
      s.ahead('gap-w1', 'image/png', { width: 100, quality: 80 }, () => big);
      s.ahead('gap-w2', 'image/png', { width: 200, quality: 80 }, () => big);
      s.ahead('gap-a1', 'image/png', { width: 300, quality: 80, format: 'avif' }, () => big);
      s.ahead('gap-a2', 'image/png', { width: 400, quality: 80, format: 'avif' }, () => big);
      const deadline = Date.now() + 2_000;
      while (times.length < 4 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(
        times.map((t) => t.tag),
        ['webp:100', 'webp:200', 'avif:300', 'avif:400'],
      );
      const webpGap = times[1].at - times[0].at;
      const webpToAvifGap = times[2].at - times[1].at;
      const avifGap = times[3].at - times[2].at;
      assert.ok(webpGap < 90, `idle WebP gap should use idleGapMs (10 ms), got ${webpGap} ms`);
      assert.ok(webpToAvifGap >= 110, `idle WebP->AVIF gap should use idleExtGapMs (140 ms), got ${webpToAvifGap} ms`);
      assert.ok(avifGap >= 110, `idle AVIF->AVIF gap should use idleExtGapMs (140 ms), got ${avifGap} ms`);
    } finally {
      await s.close();
    }

    // 2) A live request arriving during a long idleExtGapMs sleep wakes work() immediately instead of waiting out the gap
    let firstDone!: () => void;
    const firstFinished = new Promise<void>((r) => (firstDone = r));
    const s2 = new Shrinker({
      dataDir: dir(),
      quiet: true,
      quietMs: 0,
      idleGapMs: 10,
      idleExtGapMs: 600,
      convert: async (_d, want) => {
        if (want.width === 111) queueMicrotask(firstDone);
        return { out: new Uint8Array(12), type: want.format === 'avif' ? 'image/avif' : 'image/webp' };
      },
    });
    try {
      s2.ahead('wake-a1', 'image/png', { width: 111, quality: 80, format: 'avif' }, () => big);
      s2.ahead('wake-a2', 'image/png', { width: 222, quality: 80, format: 'avif' }, () => big);
      await firstFinished;
      await new Promise((r) => setTimeout(r, 20)); // now sleeping inside 600 ms idleExtGapMs
      const t0 = Date.now();
      const live = await s2.get('wake-live', 'image/png', { width: 333, quality: 80 }, () => big, 'page');
      const liveMs = Date.now() - t0;
      assert.notEqual(live, 'original');
      assert.ok(liveMs < 150, `live request must wake idleExtGapMs immediately, waited ${liveMs} ms`);
    } finally {
      await s2.close();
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

  test('EXIF-rotated PNGs auto-rotate upright in both lossy VP8 and lossless VP8L paths (1.52.1)', async () => {
    const s = new Shrinker({ dataDir: dir(), quiet: true });
    try {
      const rotatedColor = noisy(200, 400, [pngChunk('eXIf', EXIF_ORIENTATION_6)]);
      assert.deepEqual(imageSize(rotatedColor), { width: 400, height: 200 });
      const colorOut = await s.get('exif-color', 'image/png', { width: 480, quality: 82 }, () => rotatedColor, 'page');
      assert.ok(colorOut !== 'original');
      const colorBuf = readFileSync(colorOut.path);
      assert.equal(colorBuf.toString('latin1', 12, 16), 'VP8 ');
      assert.deepEqual(imageSize(colorBuf), { width: 400, height: 200 });

      const rotatedBw = cleanBwPng(200, 400, [pngChunk('eXIf', EXIF_ORIENTATION_6)]);
      assert.deepEqual(imageSize(rotatedBw), { width: 400, height: 200 });
      const bwOut = await s.get('exif-bw', 'image/png', { width: 480, quality: 82 }, () => rotatedBw, 'page');
      assert.ok(bwOut !== 'original');
      const bwBuf = readFileSync(bwOut.path);
      assert.equal(bwBuf.toString('latin1', 12, 16), 'VP8L');
      assert.deepEqual(imageSize(bwBuf), { width: 400, height: 200 });
    } finally {
      await s.close();
    }
  });

  test('crop cache key bump (c2) ignores legacy pre-fix slice files while keeping non-crop cache hits (1.52.1)', async () => {
    const dataDir = dir();
    const s = new Shrinker({ dataDir, quiet: true, convert: async () => new Uint8Array(10) });
    try {
      const key = 'page:1:v1:0';
      // Plant a legacy non-crop cache file (must STILL hit) and a legacy `|c0,1200` crop file (must MISS).
      const plant = (rawKey: string) => {
        const id = createHash('sha1').update(rawKey).digest('hex');
        const sub = join(dataDir, 'shrunk', id.slice(0, 2));
        mkdirSync(sub, { recursive: true });
        writeFileSync(join(sub, `${id}.webp`), Buffer.from('LEGACY'));
      };
      plant(`${key}|480|82`);
      plant(`${key}|480|82|c0,1200`);
      const nonCrop = s.find(key, { width: 480, quality: 82 });
      assert.ok(nonCrop && nonCrop !== 'original', 'existing non-crop cache must still hit');
      assert.equal(s.find(key, { width: 480, quality: 82, crop: { y: 0, h: 1200 } }), null, 'legacy |c0,1200 crop cache must miss');
    } finally {
      await s.close();
    }
  });
});

describe('EXIF orientation end-to-end with real JPEGs, TIFF fallback & DB migration 20 (1.52.1)', () => {
  /** Encodes noisy/patterned buffers into real EXIF-rotated JPEGs & TIFFs in a one-shot wasm-vips helper process. */
  function buildExifFixtures(workDir: string): {
    regularJpg: Buffer;
    tallCoverJpg: Buffer;
    tallSliceJpg: Buffer;
    tallSliceWebp: Buffer;
    regularTiff: Buffer;
    tallTiff: Buffer;
  } {
    const script = join(workDir, 'make-exif-fixtures.mjs');
    writeFileSync(
      script,
      `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
const { default: Vips } = await import(process.argv[3]);

const outDir = process.argv[2];
const vips = await Vips({ dynamicLibraries: [] });
vips.concurrency(1);
vips.Cache.max(0);

const EXIF6 = Buffer.from([
  0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
  0x00, 0x01,
  0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

function injectApp1(jpg) {
  const payload = Buffer.concat([Buffer.from('Exif\\0\\0', 'latin1'), EXIF6]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, payload, jpg.subarray(2)]);
}

function noisyRgb(w, h, blackXRange) {
  const buf = randomBytes(w * h * 3);
  if (blackXRange) {
    const [x0, x1] = blackXRange;
    for (let y = 0; y < h; y++) {
      buf.fill(0, (y * w + x0) * 3, (y * w + x1) * 3);
    }
  }
  return vips.Image.newFromMemory(buf, w, h, 3, 'uchar');
}

// 1) Regular portrait page stored rotated 90° CCW on disk (raw 1200x800 + ori 6 -> upright 800x1200)
const reg = noisyRgb(1200, 800);
writeFileSync(join(outDir, 'regular.jpg'), injectApp1(Buffer.from(reg.jpegsaveBuffer({ Q: 95 }))));
reg.delete();

// 2) Tall webtoon cover stored rotated (raw 1800x600 + ori 6 -> upright 600x1800, height > width*1.8)
const cov = noisyRgb(1800, 600);
writeFileSync(join(outDir, 'cover.jpg'), injectApp1(Buffer.from(cov.jpegsaveBuffer({ Q: 95 }))));
cov.delete();

// 3) Tall sliceable strip stored rotated (raw 3000x600 + ori 6 -> upright 600x3000)
// Raw x in [1200..1520) (16 px JPEG MCU-aligned) becomes upright horizontal black gutter at y in [1200..1520) after 90° CW rotation!
const tall = noisyRgb(3000, 600, [1200, 1520]);
writeFileSync(join(outDir, 'tall.jpg'), injectApp1(Buffer.from(tall.jpegsaveBuffer({ Q: 95 }))));
// Also encode as a real >64 KB libvips VP8X WebP with trailing EXIF orientation-6 chunk
const tallWebpImg = noisyRgb(3000, 600, [1200, 1520]);
tallWebpImg.setInt('orientation', 6);
const tallWebp = Buffer.from(tallWebpImg.webpsaveBuffer({ Q: 95 }));
writeFileSync(join(outDir, 'tall.webp'), tallWebp);
tallWebpImg.delete();
tall.delete();

// 4) Orientation-6 TIFFs (exercise dimensionsOf() libvips fallback since imageSize() returns null for TIFF)
const regTiff = noisyRgb(1200, 600);
regTiff.setInt('orientation', 6);
writeFileSync(join(outDir, 'regular.tif'), Buffer.from(regTiff.tiffsaveBuffer()));
regTiff.delete();

const tallTiff = noisyRgb(3000, 600, [1200, 1500]);
tallTiff.setInt('orientation', 6);
writeFileSync(join(outDir, 'tall.tif'), Buffer.from(tallTiff.tiffsaveBuffer()));
tallTiff.delete();

process.exit(0);
`,
    );
    execFileSync(process.execPath, [script, workDir, import.meta.resolve('wasm-vips')], { stdio: 'inherit' });
    return {
      regularJpg: readFileSync(join(workDir, 'regular.jpg')),
      tallCoverJpg: readFileSync(join(workDir, 'cover.jpg')),
      tallSliceJpg: readFileSync(join(workDir, 'tall.jpg')),
      tallSliceWebp: readFileSync(join(workDir, 'tall.webp')),
      regularTiff: readFileSync(join(workDir, 'regular.tif')),
      tallTiff: readFileSync(join(workDir, 'tall.tif')),
    };
  }

  let fx: ReturnType<typeof buildExifFixtures>;
  let shrinker: Shrinker;

  before(() => {
    const workDir = mkdtempSync(join(tmpdir(), 'mr-exif-e2e-'));
    fx = buildExifFixtures(workDir);
    shrinker = new Shrinker({ dataDir: mkdtempSync(join(tmpdir(), 'mr-exif-cache-')), quiet: true });
  });

  after(() => shrinker.close());

  test('orientation-6 regular JPEG page and covers produce upright dimensions and outputs', async () => {
    // imageSize() reports upright portrait dimensions
    assert.deepEqual(imageSize(fx.regularJpg), { width: 800, height: 1200 });
    assert.deepEqual(imageSize(fx.tallCoverJpg), { width: 600, height: 1800 });

    // analyze() on short upright 800x1200 page -> thumbhash, no slices
    const regLayout = await shrinker.analyze('exif-reg', 'image/jpeg', () => fx.regularJpg);
    assert.ok(regLayout && typeof regLayout.thumbhash === 'string' && regLayout.thumbhash.length >= 20);
    assert.equal(regLayout.slices, null);

    // make() non-crop page at w=480 -> upright 480x720 (never sideways 480x320!)
    const pageOut = await shrinker.get('exif-reg-page', 'image/jpeg', { width: 480, quality: 82 }, () => fx.regularJpg, 'page');
    assert.ok(pageOut !== 'original' && pageOut.type === 'image/webp');
    assert.deepEqual(imageSize(readFileSync(pageOut.path)), { width: 480, height: 720 });

    // make() portrait cover at w=230 -> upright 230x345
    const regCoverOut = await shrinker.get('exif-reg-cov', 'image/jpeg', { width: 230, quality: 82, cover: true }, () => fx.regularJpg, 'cover');
    assert.ok(regCoverOut !== 'original' && regCoverOut.type === 'image/webp');
    assert.deepEqual(imageSize(readFileSync(regCoverOut.path)), { width: 230, height: 345 });

    // make() tall webtoon cover (upright 600x1800, height > width*1.8) -> top-cropped upright 230x345
    const tallCoverOut = await shrinker.get('exif-tall-cov', 'image/jpeg', { width: 230, quality: 82, cover: true }, () => fx.tallCoverJpg, 'cover');
    assert.ok(tallCoverOut !== 'original' && tallCoverOut.type === 'image/webp');
    assert.deepEqual(imageSize(readFileSync(tallCoverOut.path)), { width: 230, height: 345 });
  });

  test('orientation-6 tall sliceable JPEG works across analyze(), single-crop make(), and multi-slice makeBatch()', async () => {
    assert.deepEqual(imageSize(fx.tallSliceJpg), { width: 600, height: 3000 });

    // analyze() rotates upright, plans slices summing to 3000, and detects the rotated black gutter at y~1200..1500
    const layout = await shrinker.analyze('exif-tall', 'image/jpeg', () => fx.tallSliceJpg);
    assert.ok(layout && Array.isArray(layout.slices) && layout.slices.length >= 3, 'tall ori-6 JPEG must be sliced');
    const totalH = layout.slices.reduce((sum, sl) => sum + sl.h, 0);
    assert.equal(totalH, 3000);
    const gutter = layout.slices.find((sl) => sl.kind === 'gutter');
    assert.ok(gutter && gutter.color === '#000000' && gutter.y >= 1180 && gutter.y <= 1220 && gutter.h >= 260, `expected rotated black gutter near y=1200, got ${JSON.stringify(gutter)}`);

    // Single-crop make() on orientation-6 tall JPEG (exercises sequential->random fallback + autorot + upright crop)
    const singleTop = await shrinker.get('exif-tall-single', 'image/jpeg', { width: 480, quality: 82, crop: { y: 0, h: 1200 } }, () => fx.tallSliceJpg, 'page');
    const singleGutter = await shrinker.get('exif-tall-single', 'image/jpeg', { width: 480, quality: 82, crop: { y: 1200, h: 320 } }, () => fx.tallSliceJpg, 'page');
    assert.ok(singleTop !== 'original' && singleGutter !== 'original');
    assert.deepEqual(imageSize(readFileSync(singleTop.path)), { width: 480, height: 960 });
    assert.deepEqual(imageSize(readFileSync(singleGutter.path)), { width: 480, height: 256 });
    // Pixel-orientation sanity check: the upright y=1200..1520 crop is solid black (< 1 KB), while noisy panel is > 50 KB
    assert.ok(singleGutter.size < 1_000, `expected solid black gutter slice to be tiny, got ${singleGutter.size} B`);
    assert.ok(singleTop.size > 50_000, `expected noisy panel slice to be large, got ${singleTop.size} B`);

    // Multi-slice makeBatch() on orientation-6 tall JPEG -> 1 read, all 3 slices upright with rotated pixels
    const crops = [
      { y: 0, h: 1200 },
      { y: 1200, h: 320 },
      { y: 1520, h: 1480 },
    ];
    let reads = 0;
    const readTall = async () => {
      reads++;
      return fx.tallSliceJpg;
    };
    const batchMid = await shrinker.get('exif-tall-batch', 'image/jpeg', { width: 480, quality: 82, crop: crops[1] }, readTall, 'page', false, crops);
    assert.equal(reads, 1);
    assert.ok(batchMid !== 'original');
    assert.deepEqual(imageSize(readFileSync(batchMid.path)), { width: 480, height: 256 });
    assert.ok(batchMid.size < 1_000, `batch gutter slice should be solid black (<1 KB), got ${batchMid.size} B`);

    const batchTop = shrinker.find('exif-tall-batch', { width: 480, quality: 82, crop: crops[0] });
    const batchBot = shrinker.find('exif-tall-batch', { width: 480, quality: 82, crop: crops[2] });
    assert.ok(batchTop && batchTop !== 'original' && batchBot && batchBot !== 'original');
    assert.deepEqual(imageSize(readFileSync(batchTop.path)), { width: 480, height: 960 });
    assert.deepEqual(imageSize(readFileSync(batchBot.path)), { width: 480, height: 1184 });
    assert.ok(batchTop.size > 50_000 && batchBot.size > 50_000);
  });

  test('orientation-6 tall >64 KB WebP with trailing EXIF works end-to-end across imageSize(), analyze(), and makeBatch() (1.52.1)', async () => {
    assert.ok(fx.tallSliceWebp.length > 65_536, `expected >64 KB WebP, got ${fx.tallSliceWebp.length} B`);
    assert.equal(imageSize(fx.tallSliceWebp.subarray(0, 65_536)), null);
    assert.deepEqual(imageSize(fx.tallSliceWebp), { width: 600, height: 3000 });

    const layout = await shrinker.analyze('exif-tall-webp', 'image/webp', () => fx.tallSliceWebp);
    assert.ok(layout && Array.isArray(layout.slices) && layout.slices.length >= 3, 'tall ori-6 WebP must be sliced');
    assert.equal(
      layout.slices.reduce((sum, sl) => sum + sl.h, 0),
      3000,
    );
    const gutter = layout.slices.find((sl) => sl.kind === 'gutter');
    assert.ok(gutter && gutter.color === '#000000' && gutter.y >= 1180 && gutter.y <= 1220 && gutter.h >= 260, `expected rotated black gutter near y=1200, got ${JSON.stringify(gutter)}`);

    const crops = [
      { y: 0, h: 1200 },
      { y: 1200, h: 320 },
      { y: 1520, h: 1480 },
    ];
    const batchMid = await shrinker.get('exif-tall-webp-batch', 'image/webp', { width: 480, quality: 82, crop: crops[1] }, () => fx.tallSliceWebp, 'page', false, crops);
    assert.ok(batchMid !== 'original');
    assert.deepEqual(imageSize(readFileSync(batchMid.path)), { width: 480, height: 256 });
    assert.ok(batchMid.size < 3_000, `batch gutter slice should be nearly solid black (<3 KB), got ${batchMid.size} B`);
    const batchTop = shrinker.find('exif-tall-webp-batch', { width: 480, quality: 82, crop: crops[0] });
    const batchBot = shrinker.find('exif-tall-webp-batch', { width: 480, quality: 82, crop: crops[2] });
    assert.ok(batchTop && batchTop !== 'original' && batchBot && batchBot !== 'original');
    assert.deepEqual(imageSize(readFileSync(batchTop.path)), { width: 480, height: 960 });
    assert.deepEqual(imageSize(readFileSync(batchBot.path)), { width: 480, height: 1184 });
  });

  test('post-IDAT PNG eXIf is ignored consistently by imageSize() and libvips shrinker (1.52.1)', async () => {
    const base = noisy(200, 400);
    const iendLen = 12;
    const postIdat = Buffer.concat([base.subarray(0, base.length - iendLen), pngChunk('eXIf', EXIF_ORIENTATION_6), base.subarray(base.length - iendLen)]);
    assert.deepEqual(imageSize(postIdat), { width: 200, height: 400 });
    const out = await shrinker.get('post-idat-png', 'image/png', { width: 480, quality: 82 }, () => postIdat, 'page');
    assert.ok(out !== 'original');
    assert.deepEqual(imageSize(readFileSync(out.path)), { width: 200, height: 400 });
  });

  test('dimensionsOf() libvips fallback auto-rotates orientation-6 TIFFs in make() and analyze()', async () => {
    assert.equal(imageSize(fx.regularTiff), null);
    assert.equal(imageSize(fx.tallTiff), null);

    const tiffOut = await shrinker.get('exif-tiff-reg', 'image/tiff', { width: 480, quality: 82 }, () => fx.regularTiff, 'page');
    assert.ok(tiffOut !== 'original' && tiffOut.type === 'image/webp');
    assert.deepEqual(imageSize(readFileSync(tiffOut.path)), { width: 480, height: 960 });

    const tiffLayout = await shrinker.analyze('exif-tiff-tall', 'image/tiff', () => fx.tallTiff);
    assert.ok(tiffLayout && Array.isArray(tiffLayout.slices) && tiffLayout.slices.length >= 3);
    assert.equal(
      tiffLayout.slices.reduce((sum, sl) => sum + sl.h, 0),
      3000,
    );
  });

  test('DB migration 20 resets lib_chapters.sized and clears page_layouts while preserving user data', () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'mr-mig20-')), 'reader.db');
    const old = openDb(dbPath, 19);
    old.prepare("INSERT INTO users (id, username, role, created_at) VALUES (1, 'owner', 'admin', '2026-12-01T00:00:00Z')").run();
    old.prepare("INSERT INTO libraries (id, path, added_at) VALUES (1, '/lib', '2026-12-01T00:00:00Z')").run();
    old.prepare("INSERT INTO lib_series (id, library_id, folder, title, added_at) VALUES (10, 1, 'S', 'S', '2026-12-01T00:00:00Z')").run();
    old
      .prepare(
        "INSERT INTO lib_chapters (id, series_id, file, kind, size, mtime, pages, page_count, sized, added_at) VALUES (100, 10, '1.cbz', 'zip', 10, 1, '[[\"001.jpg\",1200,800]]', 1, 1, '2026-12-01T00:00:00Z'), (101, 10, '2.cbz', 'zip', 10, 1, '[[\"001.jpg\",null,null]]', 1, 0, '2026-12-01T00:00:00Z')",
      )
      .run();
    old.prepare("INSERT INTO page_layouts (chapter_id, page_index, version, thumbhash, slices) VALUES (100, 0, 'v1', 'HASH', '[]')").run();
    old.prepare("INSERT INTO progress (user_id, chapter_id, series_id, page, pages, completed, updated_at) VALUES (1, 100, 10, 0, 1, 0, '2026-12-01T00:00:00Z')").run();
    old.close();

    const db = openDb(dbPath);
    try {
      const uv = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
      assert.ok(uv >= 20, `expected user_version >= 20, got ${uv}`);
      const chapters = db.prepare('SELECT id, sized FROM lib_chapters ORDER BY id').all() as { id: number; sized: number }[];
      assert.deepEqual(
        chapters.map((c) => ({ ...c })),
        [
          { id: 100, sized: 0 },
          { id: 101, sized: 0 },
        ],
      );
      const layoutCount = (db.prepare('SELECT COUNT(*) AS n FROM page_layouts').get() as { n: number }).n;
      assert.equal(layoutCount, 0);
      const progCount = (db.prepare('SELECT COUNT(*) AS n FROM progress').get() as { n: number }).n;
      assert.equal(progCount, 1);
    } finally {
      db.close();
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

describe('single-pass batch slicing, slice pre-warming & async ZIP reads (1.52.1)', () => {
  let r: Reader;
  let token: string;
  let version: string;

  before(async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-batch-slice-'));
    const seriesDir = join(lib, 'Tall Webtoon');
    mkdirSync(seriesDir, { recursive: true });
    writeFileSync(
      join(seriesDir, 'Chapter 1.cbz'),
      zip([
        { name: '001.png', data: noisy(400, 3600) },
        { name: '002.png', data: noisy(400, 3600) },
        { name: '003.png', data: noisy(400, 3600) },
      ]),
    );
    writeJson(
      join(seriesDir, 'manhua.json'),
      sidecar({
        title: 'Tall Webtoon',
        scraperId: 88,
        chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 880 }],
      }),
    );
    r = await readerServer({ lib });
    token = (await twoUsers(r)).reader;
    r.app.shrinker.enabled = false;
    const init = (await r.call('GET', '/api/chapters/880', { token })).body;
    version = init.version;
    const slicesJson = JSON.stringify([
      { kind: 'img', y: 0, h: 1200, slice: 0, thumbhash: 'S0' },
      { kind: 'img', y: 1200, h: 1200, slice: 1, thumbhash: 'S1' },
      { kind: 'img', y: 2400, h: 1200, slice: 2, thumbhash: 'S2' },
    ]);
    const ins = r.app.db.prepare(
      'INSERT OR REPLACE INTO page_layouts (chapter_id, version, page_index, thumbhash, slices) VALUES (?, ?, ?, ?, ?)',
    );
    for (const idx of [0, 1, 2]) ins.run(880, version, idx, `H${idx}`, slicesJson);
    r.app.shrinker.enabled = true;
  });

  after(() => r.close());

  test('serving slice 0 batch-caches sibling slices, pre-warms next pages slices, and uses async ZIP reads', async () => {
    const origSyncPage = r.app.library.page.bind(r.app.library);
    const origAsyncPage = r.app.library.pageAsync.bind(r.app.library);
    let syncCalls = 0;
    let asyncCalls = 0;
    r.app.library.page = ((...args: Parameters<typeof origSyncPage>) => {
      syncCalls++;
      return origSyncPage(...args);
    }) as typeof r.app.library.page;
    r.app.library.pageAsync = (async (...args: Parameters<typeof origAsyncPage>) => {
      asyncCalls++;
      return origAsyncPage(...args);
    }) as typeof r.app.library.pageAsync;

    try {
      const res = await fetch(`${r.url}/api/chapters/880/pages/0?v=${version}&slice=0&w=480&token=${token}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/webp');
      const buf = Buffer.from(await res.arrayBuffer());
      assert.deepEqual(imageSize(buf), { width: 400, height: 1200 });

      // Sibling slices 1 & 2 of page 0 are already cached on disk immediately from the single batch pass
      const p0s1 = r.app.shrinker.find(`page:880:${version}:0`, { width: 480, quality: 82, crop: { y: 1200, h: 1200 } });
      const p0s2 = r.app.shrinker.find(`page:880:${version}:0`, { width: 480, quality: 82, crop: { y: 2400, h: 1200 } });
      assert.ok(p0s1 && p0s1 !== 'original', 'page 0 slice 1 should be cached immediately');
      assert.ok(p0s2 && p0s2 !== 'original', 'page 0 slice 2 should be cached immediately');

      // Wait for idle pre-warming of upcoming pages 1 and 2 to complete
      const deadline = Date.now() + 5_000;
      const p1Want = { width: 480, quality: 82, crop: { y: 2400, h: 1200 } };
      const p2Want = { width: 480, quality: 82, crop: { y: 2400, h: 1200 } };
      while (Date.now() < deadline) {
        if (r.app.shrinker.find(`page:880:${version}:1`, p1Want) && r.app.shrinker.find(`page:880:${version}:2`, p2Want)) break;
        await new Promise((res2) => setTimeout(res2, 50));
      }
      assert.ok(r.app.shrinker.find(`page:880:${version}:1`, { width: 480, quality: 82, crop: { y: 0, h: 1200 } }), 'page 1 slice 0 pre-warmed');
      assert.ok(r.app.shrinker.find(`page:880:${version}:1`, p1Want), 'page 1 slice 2 pre-warmed');
      assert.ok(r.app.shrinker.find(`page:880:${version}:2`, p2Want), 'page 2 slice 2 pre-warmed');

      // Zero synchronous library.page() calls; each of the 3 pages was read asynchronously once!
      assert.equal(syncCalls, 0);
      assert.equal(asyncCalls, 3);
    } finally {
      r.app.library.page = origSyncPage;
      r.app.library.pageAsync = origAsyncPage;
    }
  });

  test('AVIF slice pre-warming from chapter page route queues per-slice idle jobs strictly within canAvif()', async () => {
    const origAhead = r.app.shrinker.ahead.bind(r.app.shrinker);
    const aheadCalls: { key: string; fmt: string; crop?: { y: number; h: number }; siblings?: { y: number; h: number }[] }[] = [];
    r.app.shrinker.ahead = ((key, type, want, source, siblings) => {
      aheadCalls.push({ key, fmt: want.format ?? 'webp', crop: want.crop, siblings });
      return origAhead(key, type, want, source, siblings);
    }) as typeof r.app.shrinker.ahead;

    try {
      // Request slice 0 with AVIF capability; pages are 400x3600 with 3x1200 slices (all within canAvif)
      const res = await fetch(`${r.url}/api/chapters/880/pages/0?v=${version}&slice=0&w=480&token=${token}`, {
        headers: { 'X-MR-Codecs': 'avif,webp' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/webp');

      const avifCalls = aheadCalls.filter((c) => c.fmt === 'avif');
      assert.ok(avifCalls.length >= 3, `expected AVIF prewarm calls for current + upcoming pages, got ${avifCalls.length}`);
      // Wait for any idle WebP pre-warming of pages 1 and 2 to settle (if test runs standalone)
      const webpDeadline = Date.now() + 5_000;
      while (Date.now() < webpDeadline) {
        if (
          r.app.shrinker.find(`page:880:${version}:1`, { width: 480, quality: 82, crop: { y: 2400, h: 1200 } }) &&
          r.app.shrinker.find(`page:880:${version}:2`, { width: 480, quality: 82, crop: { y: 2400, h: 1200 } })
        ) {
          break;
        }
        await new Promise((res2) => setTimeout(res2, 25));
      }
      // Every queued AVIF job in shrinker.pending must be an individual slice (no AVIF convertBatch):
      // page 0 (3 slices) + page 1 (3 slices) + page 2 (3 slices) = 9 individual AVIF jobs waiting for quiet!
      assert.equal(r.app.shrinker.pending, 9, `expected 9 individual idle AVIF slice jobs queued, got ${r.app.shrinker.pending}`);

      // Oversized explicit ?fmt=avif slice prewarm must NOT queue siblings exceeding canAvif()
      // Add an oversized crop entry to page 0 layout (400px * 25000px = 10M px > MAX_AVIF_PIXELS)
      const origLayout = r.app.db
        .prepare('SELECT thumbhash, slices FROM page_layouts WHERE chapter_id = 880 AND version = ? AND page_index = 0')
        .get(version) as { thumbhash: string; slices: string };
      try {
        const mixedSlices = JSON.stringify([
          { kind: 'img', y: 0, h: 1200, slice: 0, thumbhash: 'S0' },
          { kind: 'img', y: 1200, h: 25000, slice: 1, thumbhash: 'BIG' },
          { kind: 'img', y: 2400, h: 1200, slice: 2, thumbhash: 'S2' },
        ]);
        r.app.db
          .prepare('UPDATE page_layouts SET slices = ? WHERE chapter_id = 880 AND version = ? AND page_index = 0')
          .run(mixedSlices, version);
        aheadCalls.length = 0;
        const origGet = r.app.shrinker.get.bind(r.app.shrinker);
        const getSiblingsSeen: ({ y: number; h: number }[] | undefined)[] = [];
        r.app.shrinker.get = ((key, type, want, source, kind, ahead, siblings) => {
          getSiblingsSeen.push(siblings);
          return origGet(key, type, want, source, kind, ahead, siblings);
        }) as typeof r.app.shrinker.get;
        try {
          const explicitRes = await fetch(`${r.url}/api/chapters/880/pages/0?v=${version}&slice=0&w=480&fmt=avif&token=${token}`);
          assert.equal(explicitRes.status, 200);
          assert.equal(explicitRes.headers.get('content-type'), 'image/avif');
          // Neither get() nor prewarmSlices() should pass the oversized 25000px slice for AVIF
          assert.equal(
            getSiblingsSeen.some((sibs) => sibs?.some((c) => c.h === 25000)),
            false,
            'explicit AVIF get() must filter sibling crops by canAvif()',
          );
          const curAvifAhead = aheadCalls.filter((c) => c.key === `page:880:${version}:0` && c.fmt === 'avif');
          assert.equal(
            curAvifAhead.some((c) => c.crop?.h === 25000 || c.siblings?.some((s) => s.h === 25000)),
            false,
            'prewarmSlices() must filter AVIF sibling crops by canAvif()',
          );
        } finally {
          r.app.shrinker.get = origGet;
        }
      } finally {
        r.app.db
          .prepare('UPDATE page_layouts SET slices = ? WHERE chapter_id = 880 AND version = ? AND page_index = 0')
          .run(origLayout.slices, version);
      }
    } finally {
      r.app.shrinker.ahead = origAhead;
    }
  });
});

describe('whole-page tall ahead skip & >16,383 px WebP route guards (1.52.2)', () => {
  let r: Reader;
  let token: string;
  let version: string;

  function solidPng(w: number, h: number, rgb: [number, number, number]): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const stride = w * 3 + 1;
    const row = Buffer.alloc(stride);
    row[0] = 0;
    for (let x = 0; x < w; x++) {
      row[1 + x * 3] = rgb[0];
      row[2 + x * 3] = rgb[1];
      row[3 + x * 3] = rgb[2];
    }
    const rows = Buffer.allocUnsafe(h * stride);
    for (let y = 0; y < h; y++) row.copy(rows, y * stride);
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', deflateSync(rows)),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
  }

  before(async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-giant-guard-'));
    const seriesDir = join(lib, 'Giant Strip');
    mkdirSync(seriesDir, { recursive: true });
    writeFileSync(
      join(seriesDir, 'Chapter 1.cbz'),
      zip([
        { name: '001.png', data: noisy(400, 600) },
        { name: '002.png', data: solidPng(400, 3600, [40, 80, 120]) },
        { name: '003.png', data: noisy(400, 600) },
        { name: '004.png', data: solidPng(32, 16_500, [200, 80, 40]) },
      ]),
    );
    writeJson(
      join(seriesDir, 'manhua.json'),
      sidecar({
        title: 'Giant Strip',
        scraperId: 92,
        chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 920 }],
      }),
    );
    r = await readerServer({ lib });
    token = (await twoUsers(r)).reader;
    r.app.shrinker.enabled = false;
    const init = (await r.call('GET', '/api/chapters/920', { token })).body;
    version = init.version;
    r.app.shrinker.enabled = true;
  });

  after(() => r.close());

  test('whole-page GET skips shrinker.ahead on upcoming tall pages and skips shrinker.get on >16,383 px WebP without error logs', async () => {
    const origAhead = r.app.shrinker.ahead.bind(r.app.shrinker);
    const origGet = r.app.shrinker.get.bind(r.app.shrinker);
    const origErr = console.error;
    const aheadKeys: { key: string; fmt: string }[] = [];
    const getKeys: string[] = [];
    const errors: string[] = [];

    r.app.shrinker.ahead = ((key, type, want, source, siblings) => {
      aheadKeys.push({ key, fmt: want.format ?? 'webp' });
      return origAhead(key, type, want, source, siblings);
    }) as typeof r.app.shrinker.ahead;
    r.app.shrinker.get = ((key, type, want, source, kind, ahead, siblings) => {
      getKeys.push(key);
      return origGet(key, type, want, source, kind, ahead, siblings);
    }) as typeof r.app.shrinker.get;
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '));

    try {
      // Request whole short page 0 with AVIF capability:
      // upcoming page 2 (400x600 <= SLICE_MIN_HEIGHT) SHOULD pre-warm;
      // upcoming tall pages 1 (400x3600) and 3 (32x16500) MUST NEVER be queued for whole-page ahead!
      const p0 = await fetch(`${r.url}/api/chapters/920/pages/0?v=${version}&w=480&token=${token}`, {
        headers: { 'X-MR-Codecs': 'avif,webp' },
      });
      assert.equal(p0.status, 200);
      assert.ok(
        aheadKeys.some((a) => a.key === `page:920:${version}:2` && a.fmt === 'webp'),
        'short upcoming page 2 should queue WebP ahead',
      );
      assert.ok(
        aheadKeys.some((a) => a.key === `page:920:${version}:2` && a.fmt === 'avif'),
        'short upcoming page 2 should queue AVIF ahead',
      );
      assert.equal(
        aheadKeys.some((a) => a.key === `page:920:${version}:1` || a.key === `page:920:${version}:3`),
        false,
        `tall upcoming pages 1 & 3 must not queue whole-page ahead, got ${JSON.stringify(aheadKeys)}`,
      );

      // Request whole giant page 3 (>16,383 px): must skip shrinker.get() cleanly and serve original PNG with zero error logs
      getKeys.length = 0;
      const p3 = await fetch(`${r.url}/api/chapters/920/pages/3?v=${version}&w=480&token=${token}`);
      assert.equal(p3.status, 200);
      assert.equal(p3.headers.get('content-type'), 'image/png');
      assert.deepEqual(getKeys, [] as string[], 'giant >16,383 px WebP page must skip shrinker.get()');

      // Chapter pack with ?w=480 must also skip shrinker.get() on giant page 3 and embed original PNG cleanly
      getKeys.length = 0;
      const packRes = await fetch(`${r.url}/api/chapters/920/pack?v=${version}&w=480&token=${token}`);
      assert.equal(packRes.status, 200);
      const packBuf = Buffer.from(await packRes.arrayBuffer());
      const parsed = parsePackHeader(packBuf)!;
      assert.equal(parsed.entries.length, 4);
      assert.equal(parsed.entries[3].mime, 'image/png');
      assert.equal(getKeys.includes(`page:920:${version}:3`), false, 'pack must skip shrinker.get() on >16,383 px WebP page');

      assert.deepEqual(errors, [], `expected zero console.error logs, got: ${errors.join('; ')}`);
    } finally {
      r.app.shrinker.ahead = origAhead;
      r.app.shrinker.get = origGet;
      console.error = origErr;
    }
  });
});
