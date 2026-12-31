/**
 * Server-side resilient reading suite (docs/resilient-reading-paper.md):
 * - ThumbHash encoding
 * - Gutter-aligned vertical strip slicing & virtual gutter collapse
 * - Content-adaptive compression (clean B&W VP8L, scanned B&W levels clamping, dual-pipeline AVIF/JXL)
 * - Resumable binary Chapter-Pack (`MRPK` v1) with HTTP Range support
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';

import { imageSize } from '../images.ts';
import { buildPack, PACK_MAGIC, parsePackHeader, WHOLE_PAGE_SLICE } from '../pack.ts';
import { computeRowStats, planSlices } from '../slice.ts';
import { rgbaToThumbHash, rgbaToThumbHashBase64 } from '../thumbhash.ts';
import { readerServer, twoUsers, type Reader } from './helpers.ts';
import { sidecar, writeJson, zip } from './fixtures.ts';

/** Builds an RGB PNG from a row generator `(x, y) => [r, g, b]`. */
function rgbPng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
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
  const stride = width * 3 + 1;
  const rows = Buffer.allocUnsafe(height * stride);
  for (let y = 0; y < height; y++) {
    const base = y * stride;
    rows[base] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      rows[base + 1 + x * 3] = r;
      rows[base + 2 + x * 3] = g;
      rows[base + 3 + x * 3] = b;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('thumbhash', () => {
  test('encodes compact base64 ThumbHashes for opaque and translucent thumbnails', () => {
    const rgba = new Uint8Array(16 * 24 * 4);
    for (let i = 0; i < 16 * 24; i++) {
      rgba[i * 4] = (i * 7) & 255;
      rgba[i * 4 + 1] = 120;
      rgba[i * 4 + 2] = 200;
      rgba[i * 4 + 3] = 255;
    }
    const bytes = rgbaToThumbHash(16, 24, rgba);
    assert.ok(bytes.length >= 20 && bytes.length <= 36, `unexpected length ${bytes.length}`);
    const b64 = rgbaToThumbHashBase64(16, 24, rgba);
    assert.equal(Buffer.from(b64, 'base64').length, bytes.length);
    // alpha variant
    rgba[3] = 128;
    const withAlpha = rgbaToThumbHash(16, 24, rgba);
    assert.ok(withAlpha.length >= 20);
    assert.throws(() => rgbaToThumbHash(0, 10, new Uint8Array(0)));
  });
});

describe('gutter-aligned strip slicing', () => {
  test('leaves short pages untouched, collapses blank gutters, and covers full height seamlessly', () => {
    const shortStats = Array.from({ length: 1800 }, () => ({ r: 100, g: 100, b: 100, variance: 500 }));
    assert.equal(planSlices(1800, shortStats), null);

    // 4500 px webtoon strip: panel [0..1400], pure black gutter [1400..1700], panel [1700..4500]
    const tallStats = Array.from({ length: 4500 }, (_, y) => {
      if (y >= 1400 && y < 1700) return { r: 0, g: 0, b: 0, variance: 0 };
      if (y === 3150) return { r: 255, g: 255, b: 255, variance: 0.2 }; // narrow clean cut inside 2nd segment
      return { r: 120, g: 80, b: 160, variance: 900 };
    });
    const slices = planSlices(4500, tallStats)!;
    assert.ok(slices && slices.length >= 4);
    // Exact coverage [0..4500) with zero gaps or overlaps
    let cursor = 0;
    for (const s of slices) {
      assert.equal(s.y, cursor);
      assert.ok(s.h > 0);
      cursor += s.h;
    }
    assert.equal(cursor, 4500);
    const gutter = slices.find((s) => s.kind === 'gutter');
    assert.deepEqual(gutter, { kind: 'gutter', y: 1400, h: 300, color: '#000000' });
    // Second segment cut should snap right to the clean y=3150 low-variance row!
    const cutSlice = slices.find((s) => s.kind === 'img' && s.y === 1700);
    assert.ok(cutSlice && cutSlice.y + cutSlice.h === 3150);
  });

  test('never collapses a 100% uniform solid tall page into zero images', () => {
    const flat = Array.from({ length: 3000 }, () => ({ r: 128, g: 128, b: 128, variance: 0 }));
    const slices = planSlices(3000, flat)!;
    assert.ok(slices && slices.length === 2);
    assert.ok(slices.every((s) => s.kind === 'img'));
    assert.equal(slices[0].h + slices[1].h, 3000);
  });

  test('computeRowStats measures zero variance on solid rows and high variance on patterned rows', () => {
    const px = new Uint8Array(4 * 2 * 3);
    // row 0: solid white
    px.fill(255, 0, 12);
    // row 1: alternating black & white
    px.set([0, 0, 0, 255, 255, 255, 0, 0, 0, 255, 255, 255], 12);
    const stats = computeRowStats(px, 4, 2, 3);
    assert.equal(stats[0].variance, 0);
    assert.ok(stats[1].variance > 10_000);
  });
});

describe('MRPK chapter pack format', () => {
  test('builds and parses multi-page binary packs accurately', () => {
    const p0 = Buffer.from([1, 2, 3, 4, 5]);
    const p1 = Buffer.from([9, 8, 7]);
    const packed = buildPack([
      { pageIndex: 0, mime: 'image/webp', data: p0 },
      { pageIndex: 1, sliceIndex: 2, mime: 'image/avif', data: p1 },
    ]);
    assert.equal(packed.toString('latin1', 0, 4), PACK_MAGIC);
    const parsed = parsePackHeader(packed)!;
    assert.equal(parsed.totalBytes, packed.length);
    assert.equal(parsed.entries.length, 2);
    assert.equal(parsed.entries[0].sliceIndex, WHOLE_PAGE_SLICE);
    assert.equal(parsed.entries[0].mime, 'image/webp');
    assert.deepEqual(packed.subarray(parsed.entries[0].offset, parsed.entries[0].offset + parsed.entries[0].length), p0);
    assert.equal(parsed.entries[1].sliceIndex, 2);
    assert.equal(parsed.entries[1].mime, 'image/avif');
    assert.deepEqual(packed.subarray(parsed.entries[1].offset, parsed.entries[1].offset + parsed.entries[1].length), p1);
    assert.throws(() => parsePackHeader(Buffer.from('NOPE000000000000')));
  });
});

describe('resilient reading server endpoints', () => {
  let r: Reader;
  let token: string;

  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-resilient-'));
    const seriesDir = join(dir, 'Webtoon Lab');
    mkdirSync(seriesDir, { recursive: true });
    // Page 0: Tall 400x3600 strip with colorful panels and a 260 px pure-black gutter at y=1400..1660
    const tallStrip = rgbPng(400, 3600, (x, y) => {
      if (y >= 1400 && y < 1660) return [0, 0, 0];
      return [(x * 3 + y) & 255, (y * 2) & 255, ((x ^ y) * 5) & 255];
    });
    // Page 1: Clean digital B&W manga 400x600 (halftone + ink borders -> VP8L lossless super-compression)
    const bwManga = rgbPng(400, 600, (x, y) => {
      if (x < 20 || x >= 380 || y < 20 || y >= 580) return [255, 255, 255];
      if (x < 24 || x >= 376 || y < 24 || y >= 576) return [0, 0, 0];
      const dot = (x + y) % 6 < 2 && (x - y + 4000) % 6 < 2;
      return dot ? [16, 16, 16] : [255, 255, 255];
    });
    writeFileSync(
      join(seriesDir, 'Chapter 1.cbz'),
      zip([
        { name: '001.png', data: tallStrip },
        { name: '002.png', data: bwManga },
      ]),
    );
    writeJson(
      join(seriesDir, 'manhua.json'),
      sidecar({
        title: 'Webtoon Lab',
        scraperId: 99,
        chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 990 }],
      }),
    );
    r = await readerServer({ lib: dir });
    token = (await twoUsers(r)).reader;
  });

  after(() => r.close());

  test('chapter response includes pack_url, inline thumbhash, and gutter-collapsed slices; slice & codec endpoints work', async () => {
    let ch = (await r.call('GET', '/api/chapters/990', { token })).body;
    // On a cold runner where wasm-vips boot exceeded the inline budget, background analysis populates SQLite right behind it
    for (let i = 0; i < 10 && !ch.pages[0]?.thumbhash; i++) {
      await new Promise((res) => setTimeout(res, 200));
      ch = (await r.call('GET', '/api/chapters/990', { token })).body;
    }
    assert.match(ch.pack_url, /^\/api\/chapters\/990\/pack\?v=/);
    const p0 = ch.pages[0];
    assert.equal(p0.height, 3600);
    assert.ok(typeof p0.thumbhash === 'string' && p0.thumbhash.length >= 20, 'page 0 should carry ThumbHash');
    assert.ok(Array.isArray(p0.slices) && p0.slices.length >= 3, 'tall strip should be sliced');
    const gutter = p0.slices.find((s: { kind: string }) => s.kind === 'gutter');
    assert.ok(gutter && gutter.color === '#000000' && gutter.h >= 200, 'black gutter should be collapsed');
    const firstImg = p0.slices.find((s: { kind: string }) => s.kind === 'img');
    assert.ok(firstImg.thumbhash && firstImg.url.includes('slice=0'));

    // Fetch slice 0 over HTTP
    const sliceRes = await fetch(`${r.url}${firstImg.url}&w=480&token=${token}`);
    assert.equal(sliceRes.status, 200);
    assert.equal(sliceRes.headers.get('content-type'), 'image/webp');
    const sliceBuf = Buffer.from(await sliceRes.arrayBuffer());
    const dim = imageSize(sliceBuf);
    assert.ok(dim && Math.abs(dim.height - firstImg.h) <= 2, `slice height ${dim?.height} should match ${firstImg.h}`);

    // Ultra-lite tier
    const ultraRes = await fetch(`${r.url}${p0.url}&w=480&lite=1&ultra=1&token=${token}`);
    assert.equal(ultraRes.status, 200);
    assert.equal(ultraRes.headers.get('content-type'), 'image/webp');

    // Explicit AVIF & JXL on colorful page 0 (much smaller than raw RGB PNG) via extended recycled worker
    const avifRes = await fetch(`${r.url}${p0.url}&w=480&fmt=avif&token=${token}`);
    assert.equal(avifRes.status, 200);
    assert.equal(avifRes.headers.get('content-type'), 'image/avif');
    const jxlRes = await fetch(`${r.url}${p0.url}&w=480&fmt=jxl&token=${token}`);
    assert.equal(jxlRes.status, 200);
    assert.equal(jxlRes.headers.get('content-type'), 'image/jxl');
    // Byte-size guard: if an already tiny synthetic PNG beats AVIF, server keeps original instead of inflating
    const tinyAvif = await fetch(`${r.url}${ch.pages[1].url}&w=480&fmt=avif&token=${token}`);
    assert.equal(tinyAvif.status, 200);
    assert.match(tinyAvif.headers.get('content-type')!, /^image\/(avif|png)$/);
  });

  test('chapter pack endpoint streams MRPK v1 and resumes mid-download via HTTP Range', async () => {
    const ch = (await r.call('GET', '/api/chapters/990', { token })).body;
    const packUrl = `${r.url}${ch.pack_url}&w=480&lite=1&token=${token}`;
    const fullRes = await fetch(packUrl);
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers.get('content-type'), 'application/x-manhua-pack');
    assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
    const full = Buffer.from(await fullRes.arrayBuffer());
    const parsed = parsePackHeader(full)!;
    assert.equal(parsed.entries.length, 2);
    assert.equal(parsed.totalBytes, full.length);

    // Partial Range resume (simulating reconnect after tunnel dropout!)
    const split = Math.floor(full.length / 2);
    const part1 = await fetch(packUrl, { headers: { Range: `bytes=0-${split - 1}` } });
    const part2 = await fetch(packUrl, { headers: { Range: `bytes=${split}-` } });
    assert.equal(part1.status, 206);
    assert.equal(part2.status, 206);
    const joined = Buffer.concat([Buffer.from(await part1.arrayBuffer()), Buffer.from(await part2.arrayBuffer())]);
    assert.deepEqual(joined, full);

    // Invalid Range -> 416
    const bad = await fetch(packUrl, { headers: { Range: `bytes=${full.length + 100}-` } });
    assert.equal(bad.status, 416);
  });
});

describe('quickTall targeting from saved progress (1.52.2)', () => {
  let r: Reader;
  let token: string;

  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-quicktall-'));
    const seriesDir = join(dir, 'Resume Strip');
    mkdirSync(seriesDir, { recursive: true });
    // 10 tall strips (200x2600) with a solid black gutter at y=1100..1360
    const strip = rgbPng(200, 2600, (x, y) => {
      if (y >= 1100 && y < 1360) return [0, 0, 0];
      return [(x * 3 + y) & 255, (y * 2) & 255, ((x ^ y) * 5) & 255];
    });
    const entries = Array.from({ length: 10 }, (_, i) => ({
      name: `${String(i + 1).padStart(3, '0')}.png`,
      data: strip,
    }));
    writeFileSync(join(seriesDir, 'Chapter 1.cbz'), zip(entries));
    writeJson(
      join(seriesDir, 'manhua.json'),
      sidecar({
        title: 'Resume Strip',
        scraperId: 91,
        chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 910 }],
      }),
    );
    r = await readerServer({ lib: dir });
    token = (await twoUsers(r)).reader;
  });

  after(() => r.close());

  test('GET /api/chapters/:id prioritizes saved reading page sequentially in quickTall and orders background analysis outward', async () => {
    // Save reading progress at page 6 (not completed)
    const saved = await r.call('PUT', '/api/progress/910', { token, body: { page: 6, pages: 10, completed: false } });
    assert.equal(saved.status, 200);
    r.app.db.prepare('DELETE FROM page_layouts WHERE chapter_id = 910').run();

    const origAnalyze = r.app.shrinker.analyze.bind(r.app.shrinker);
    const events: string[] = [];
    const calls: { page: number; rank: string }[] = [];
    r.app.shrinker.analyze = ((key, type, source, rank = 'now') => {
      const page = Number(key.split(':').pop());
      calls.push({ page, rank });
      events.push(`start:${page}:${rank}`);
      return origAnalyze(key, type, source, rank).then((layout) => {
        events.push(`end:${page}:${rank}`);
        return layout;
      });
    }) as typeof r.app.shrinker.analyze;

    try {
      const ch = (await r.call('GET', '/api/chapters/910', { token })).body;
      // Page 6 (the opening page) and page 7 must arrive already sliced in the initial chapter response
      assert.ok(Array.isArray(ch.pages[6]?.slices) && ch.pages[6].slices.length >= 2, 'opening page 6 should be sliced in quickTall');
      assert.ok(Array.isArray(ch.pages[7]?.slices) && ch.pages[7].slices.length >= 2, 'page 7 should be sliced in quickTall');

      // Sequential quickTall: page 6 finished before page 7 even started
      const end6 = events.indexOf('end:6:now');
      const start7 = events.indexOf('start:7:now');
      assert.ok(end6 >= 0 && start7 > end6, `expected page 6 to finish before page 7 started, got ${JSON.stringify(events)}`);

      // Wait for all 10 pages to finish background analysis
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && calls.length < 10) {
        await new Promise((res) => setTimeout(res, 50));
      }
      assert.deepEqual(
        calls,
        [
          { page: 6, rank: 'now' },
          { page: 7, rank: 'now' },
          { page: 8, rank: 'idle' },
          { page: 9, rank: 'idle' },
          { page: 0, rank: 'idle' },
          { page: 1, rank: 'idle' },
          { page: 2, rank: 'idle' },
          { page: 3, rank: 'idle' },
          { page: 4, rank: 'idle' },
          { page: 5, rank: 'idle' },
        ],
      );

      // Completed progress restarts at page 0
      await r.call('PUT', '/api/progress/910', { token, body: { page: 6, pages: 10, completed: true } });
      // Wait for any in-flight analyze from first open to settle before clearing page_layouts
      const settleDeadline = Date.now() + 5_000;
      while (Date.now() < settleDeadline && events.filter((e) => e.startsWith('end:')).length < 10) {
        await new Promise((res) => setTimeout(res, 50));
      }
      r.app.db.prepare('DELETE FROM page_layouts WHERE chapter_id = 910').run();
      calls.length = 0;
      events.length = 0;

      const chDone = (await r.call('GET', '/api/chapters/910', { token })).body;
      assert.ok(Array.isArray(chDone.pages[0]?.slices) && chDone.pages[0].slices.length >= 2, 'completed chapter opens at page 0');
      assert.ok(Array.isArray(chDone.pages[1]?.slices) && chDone.pages[1].slices.length >= 2, 'completed chapter slices page 1 second');
      const end0 = events.indexOf('end:0:now');
      const start1 = events.indexOf('start:1:now');
      assert.ok(end0 >= 0 && start1 > end0, `expected page 0 to finish before page 1 started, got ${JSON.stringify(events)}`);

      const deadline2 = Date.now() + 10_000;
      while (Date.now() < deadline2 && events.filter((e) => e.startsWith('end:')).length < 10) {
        await new Promise((res) => setTimeout(res, 50));
      }
      assert.deepEqual(
        calls.map((c) => c.page),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      );
      assert.equal(calls[0].rank, 'now');
      assert.equal(calls[1].rank, 'now');
      assert.equal(calls[2].rank, 'idle');
    } finally {
      r.app.shrinker.analyze = origAnalyze;
    }
  });
});
