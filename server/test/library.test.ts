/** 1.0.0: the library folder (scanning, ids, the upgrade from 0.9.x), metadata matching, the download webhook. */
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { hashPassword } from '../auth.ts';
import { openDb } from '../db.ts';
import { imageSize } from '../images.ts';
import { adultAge, compareTitles, datesAreUploads, deriveChapter, numberFromName, parseComicInfo } from '../library.ts';
import { bestScore, normalize } from '../matching.ts';
import { listEntries, readEntry } from '../zip.ts';
import { fakeMeta, type FakeMeta } from './fakemeta.ts';
import { cbz, png, sidecar, writeJson, zip } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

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

const titles = (list: { title: string }[]) => list.map((s) => s.title);

describe('files', () => {
  test('ZIP: stored and deflated entries, partial reads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-zip-'));
    const p = join(dir, 'a.cbz');
    writeFileSync(
      p,
      zip([
        { name: 'b/1.png', data: 'one' },
        { name: 'z.txt', data: 'x'.repeat(5000), deflate: true },
        { name: 'ünï.png', data: 'u' },
        { name: 'big.png', data: png(640, 9000, randomBytes(3000).toString('hex')), deflate: true },
      ]),
    );
    const fd = openSync(p, 'r');
    try {
      const entries = listEntries(fd);
      assert.deepEqual(
        entries.map((e) => e.name),
        ['b/1.png', 'z.txt', 'ünï.png', 'big.png'],
      );
      assert.equal(readEntry(fd, entries[0]).toString(), 'one');
      assert.equal(readEntry(fd, entries[1]).toString(), 'x'.repeat(5000));
      assert.equal(readEntry(fd, entries[0], 2).toString(), 'on');
      // the head of a deflated picture is enough for its size
      assert.ok(entries[3].compressedSize > 2000);
      assert.deepEqual(imageSize(readEntry(fd, entries[3], 1024)), { width: 640, height: 9000 });
    } finally {
      closeSync(fd);
    }
    writeFileSync(p, 'not a zip at all');
    const bad = openSync(p, 'r');
    assert.throws(() => listEntries(bad));
    closeSync(bad);
  });

  test('picture sizes from their headers', () => {
    assert.deepEqual(imageSize(png(320, 4000)), { width: 320, height: 4000 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x01, 0x2c, 0x00, 0xc8, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(imageSize(jpeg), { width: 200, height: 300 });
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x40, 0x01, 0xf0, 0x00]), Buffer.alloc(10)]);
    assert.deepEqual(imageSize(gif), { width: 320, height: 240 });
    assert.equal(imageSize(Buffer.from('nothing')), null);
  });

  test('imageSize applies EXIF orientation across JPEG (II/MM, APP1 before/after SOF, malformed), PNG eXIf, and WebP EXIF (1.52.1)', () => {
    const tiffExif = (orientation: number, endian: 'II' | 'MM', extraPrefixTags = 0): Buffer => {
      const count = extraPrefixTags + 1;
      const b = Buffer.alloc(8 + 2 + count * 12 + 4);
      const w16 = (v: number, o: number) => (endian === 'II' ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o));
      const w32 = (v: number, o: number) => (endian === 'II' ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o));
      b.write(endian, 0, 'latin1');
      w16(0x002a, 2);
      w32(8, 4);
      w16(count, 8);
      for (let t = 0; t < extraPrefixTags; t++) {
        const off = 10 + t * 12;
        w16(0x0100 + t, off);
        w16(4, off + 2);
        w32(1, off + 4);
        w32(123, off + 8);
      }
      const off = 10 + extraPrefixTags * 12;
      w16(0x0112, off);
      w16(3, off + 2); // SHORT
      w32(1, off + 4);
      w16(orientation, off + 8);
      return b;
    };
    const seg = (marker: number, payload: Buffer): Buffer => {
      const h = Buffer.alloc(4);
      h[0] = 0xff;
      h[1] = marker;
      h.writeUInt16BE(payload.length + 2, 2);
      return Buffer.concat([h, payload]);
    };
    const sof0 = (w: number, h: number): Buffer => {
      const p = Buffer.alloc(15);
      p[0] = 8;
      p.writeUInt16BE(h, 1);
      p.writeUInt16BE(w, 3);
      p[5] = 3;
      return seg(0xc0, p);
    };
    const app1Exif = (tiff: Buffer): Buffer => seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]));
    const sosAndEoi = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0xff, 0xd9]);

    // Orientations 1..8 in both little-endian (II) and big-endian (MM), APP1 before SOF and after SOF
    for (const endian of ['II', 'MM'] as const) {
      for (const ori of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const expected = ori >= 5 ? { width: 800, height: 1200 } : { width: 1200, height: 800 };
        const exifSeg = app1Exif(tiffExif(ori, endian, 2));
        const beforeSof = Buffer.concat([Buffer.from([0xff, 0xd8]), exifSeg, sof0(1200, 800), sosAndEoi]);
        const afterSof = Buffer.concat([Buffer.from([0xff, 0xd8]), sof0(1200, 800), exifSeg, sosAndEoi]);
        assert.deepEqual(imageSize(beforeSof), expected, `JPEG ${endian} ori=${ori} APP1 before SOF`);
        assert.deepEqual(imageSize(afterSof), expected, `JPEG ${endian} ori=${ori} APP1 after SOF`);
      }
    }

    // Non-EXIF APP1 (XMP) before real EXIF APP1 must not shadow EXIF
    const xmpApp1 = seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>', 'latin1'));
    const xmpThenExif = Buffer.concat([Buffer.from([0xff, 0xd8]), xmpApp1, sof0(1200, 800), app1Exif(tiffExif(6, 'II')), sosAndEoi]);
    assert.deepEqual(imageSize(xmpThenExif), { width: 800, height: 1200 });

    // EXIF bytes after SOS must be ignored (scanner stops at 0xDA)
    const afterSos = Buffer.concat([Buffer.from([0xff, 0xd8]), sof0(1200, 800), Buffer.from([0xff, 0xda, 0x00, 0x04, 0x00, 0x00]), app1Exif(tiffExif(6, 'MM')), Buffer.from([0xff, 0xd9])]);
    assert.deepEqual(imageSize(afterSos), { width: 1200, height: 800 });

    // Truncated / malformed EXIF payloads degrade safely to raw SOF dimensions without throwing
    const truncatedExif = Buffer.concat([Buffer.from([0xff, 0xd8]), app1Exif(Buffer.from('II', 'latin1')), sof0(1200, 800), sosAndEoi]);
    assert.deepEqual(imageSize(truncatedExif), { width: 1200, height: 800 });

    const badMagic = Buffer.from([0x4d, 0x4d, 0x00, 0x2b, 0x00, 0x00, 0x00, 0x08]);
    assert.deepEqual(imageSize(Buffer.concat([Buffer.from([0xff, 0xd8]), app1Exif(badMagic), sof0(1200, 800), sosAndEoi])), { width: 1200, height: 800 });

    const badOffset = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0xff, 0xff, 0xff]);
    assert.deepEqual(imageSize(Buffer.concat([Buffer.from([0xff, 0xd8]), app1Exif(badOffset), sof0(1200, 800), sosAndEoi])), { width: 1200, height: 800 });

    const hugeCount = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0xff, 0xff, 0x00, 0x00]);
    assert.deepEqual(imageSize(Buffer.concat([Buffer.from([0xff, 0xd8]), app1Exif(hugeCount), sof0(1200, 800), sosAndEoi])), { width: 1200, height: 800 });

    const outOfRangeOri = Buffer.concat([Buffer.from([0xff, 0xd8]), app1Exif(tiffExif(9, 'II')), sof0(1200, 800), sosAndEoi]);
    assert.deepEqual(imageSize(outOfRangeOri), { width: 1200, height: 800 });

    // Malformed zero-length JPEG segment after SOF does not loop forever
    const zeroLenSeg = Buffer.concat([Buffer.from([0xff, 0xd8]), sof0(1200, 800), Buffer.from([0xff, 0xe2, 0x00, 0x00])]);
    assert.deepEqual(imageSize(zeroLenSeg), { width: 1200, height: 800 });

    // WebP VP8X + EXIF chunk (both raw TIFF and Exif\0\0 prefixed), including >64 KB truncated reads (1.52.1)
    const makeVp8xWebp = (w: number, h: number, exifPayload: Buffer | null, imagePayloadBytes = 0, flags = 0x08): { buf: Buffer; exifOffset: number } => {
      const vp8x = Buffer.alloc(18);
      vp8x.write('VP8X', 0, 'latin1');
      vp8x.writeUInt32LE(10, 4);
      vp8x[8] = flags;
      vp8x.writeUIntLE(w - 1, 12, 3);
      vp8x.writeUIntLE(h - 1, 15, 3);
      const chunks: Buffer[] = [Buffer.from('WEBP', 'latin1'), vp8x];
      if (imagePayloadBytes > 0) {
        const imgHdr = Buffer.alloc(8);
        imgHdr.write('VP8 ', 0, 'latin1');
        imgHdr.writeUInt32LE(imagePayloadBytes, 4);
        const imgPad = imagePayloadBytes & 1 ? Buffer.from([0]) : Buffer.alloc(0);
        chunks.push(imgHdr, Buffer.alloc(imagePayloadBytes), imgPad);
      }
      const exifOffset = 8 + chunks.reduce((n, c) => n + c.length, 0);
      if (exifPayload) {
        const pad = exifPayload.length & 1 ? Buffer.from([0]) : Buffer.alloc(0);
        const exifHdr = Buffer.alloc(8);
        exifHdr.write('EXIF', 0, 'latin1');
        exifHdr.writeUInt32LE(exifPayload.length, 4);
        chunks.push(exifHdr, exifPayload, pad);
      }
      const body = Buffer.concat(chunks);
      const riff = Buffer.alloc(8);
      riff.write('RIFF', 0, 'latin1');
      riff.writeUInt32LE(body.length, 4);
      return { buf: Buffer.concat([riff, body]), exifOffset };
    };
    assert.deepEqual(imageSize(makeVp8xWebp(1200, 800, tiffExif(6, 'II')).buf), { width: 800, height: 1200 });
    assert.deepEqual(imageSize(makeVp8xWebp(1200, 800, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiffExif(8, 'MM')])).buf), { width: 800, height: 1200 });
    assert.deepEqual(imageSize(makeVp8xWebp(1200, 800, tiffExif(3, 'II')).buf), { width: 1200, height: 800 });

    // >64 KB VP8X orientation-6 WebP with trailing EXIF: truncated buffers return null so callers read the full file
    const bigWebp = makeVp8xWebp(1200, 800, tiffExif(6, 'II'), 72_000);
    assert.ok(bigWebp.buf.length > 72_000 && bigWebp.exifOffset > 65_536);
    assert.equal(imageSize(bigWebp.buf.subarray(0, 65_536)), null, 'truncated before EXIF chunk must return null');
    assert.equal(imageSize(bigWebp.buf.subarray(0, bigWebp.exifOffset + 4)), null, 'truncated inside EXIF header must return null');
    assert.equal(imageSize(bigWebp.buf.subarray(0, bigWebp.exifOffset + 8 + 10)), null, 'truncated inside EXIF payload must return null');
    assert.deepEqual(imageSize(bigWebp.buf), { width: 800, height: 1200 }, 'full buffer returns upright dimensions');

    // Complete VP8X with EXIF flag set but missing EXIF chunk (b.length >= riffEnd) returns raw dimensions instead of null
    const missingExifWebp = makeVp8xWebp(1200, 800, null, 72_000, 0x08);
    assert.equal(imageSize(missingExifWebp.buf.subarray(0, 65_536)), null);
    assert.deepEqual(imageSize(missingExifWebp.buf), { width: 1200, height: 800 });

    // VP8X without EXIF flag set still resolves from the first 64 KB without needing a full read
    const noExifFlagWebp = makeVp8xWebp(1200, 800, null, 72_000, 0x00);
    assert.deepEqual(imageSize(noExifFlagWebp.buf.subarray(0, 65_536)), { width: 1200, height: 800 });

    // PNG with eXIf chunk: pre-IDAT applies orientation, post-IDAT is ignored to match libvips/libpng
    const basePng = png(1200, 800);
    const pngChunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
    };
    const ihdrEnd = 8 + 4 + 4 + 13 + 4;
    const iendLen = 12;
    const pngOri6 = Buffer.concat([basePng.subarray(0, ihdrEnd), pngChunk('eXIf', tiffExif(6, 'MM')), basePng.subarray(ihdrEnd)]);
    const pngOri1 = Buffer.concat([basePng.subarray(0, ihdrEnd), pngChunk('eXIf', tiffExif(1, 'II')), basePng.subarray(ihdrEnd)]);
    const pngPostIdatOri6 = Buffer.concat([
      basePng.subarray(0, basePng.length - iendLen),
      pngChunk('eXIf', tiffExif(6, 'MM')),
      basePng.subarray(basePng.length - iendLen),
    ]);
    assert.deepEqual(imageSize(pngOri6), { width: 800, height: 1200 });
    assert.deepEqual(imageSize(pngOri1), { width: 1200, height: 800 });
    assert.deepEqual(imageSize(pngPostIdatOri6), { width: 1200, height: 800 });
  });

  test('A to Z passes over quote marks and punctuation in front (1.47.0)', () => {
    const list = ['Zero', '“Banana” Fish', '...Apple', '(Un)lucky', 'Cherry', '???', '《Aria》'];
    assert.deepEqual([...list].sort(compareTitles), ['???', '...Apple', '《Aria》', '“Banana” Fish', 'Cherry', '(Un)lucky', 'Zero']);
  });

  test('ComicInfo.xml, chapter numbers and 18+ age ratings', () => {
    const ci = parseComicInfo('<ComicInfo><Series>A &amp; B</Series><Number>12.5</Number><Title>Hi</Title><AgeRating>Adults Only 18+</AgeRating></ComicInfo>');
    assert.equal(ci.series, 'A & B');
    assert.equal(adultAge(ci.age), true);
    assert.equal(adultAge('Teen'), false);
    assert.equal(numberFromName('Chapter 12.5.cbz'), 12.5);
    assert.equal(numberFromName('Solo Leveling c045 [Group].cbz'), 45);
    assert.equal(numberFromName('Ch.7'), 7);
    const d = deriveChapter('Chapter 3.cbz', { number: 4, title: 'From the sidecar' }, ci);
    assert.deepEqual([d.number, d.title], [4, 'From the sidecar']);
    assert.deepEqual([deriveChapter('Chapter 3.cbz', undefined, ci).number, deriveChapter('Chapter 3.cbz', undefined, null).number], [12.5, 3]);
  });

  test('title matching like ManhuaScraper', () => {
    assert.equal(normalize('The Tower: Return?'), normalize('tower return'));
    assert.ok(bestScore(['Solo Leveling'], ['Solo Leveling']) >= 0.99);
    assert.ok(bestScore(['Tower of God'], ['Tower of Gods', 'Kami no Tou']) < 1);
  });
});

describe('scanning', () => {
  test('a fresh library: ids of its own, other folders and part files left out', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'Bare Series'));
    writeFileSync(join(lib, 'Bare Series', 'Ch 1.cbz'), cbz('b1', 2));
    writeFileSync(join(lib, 'Bare Series', 'Ch 2.cbz.part'), 'partial');
    mkdirSync(join(lib, 'Bare Series', 'Chapter 3'));
    for (const i of [1, 2, 3]) writeFileSync(join(lib, 'Bare Series', 'Chapter 3', `${i}.png`), png(100, 100, `b3/${i}`));
    mkdirSync(join(lib, 'Loose Pages'));
    writeFileSync(join(lib, 'Loose Pages', '01.png'), png(100, 100, 'l1'));
    writeFileSync(join(lib, 'Loose Pages', '02.png'), png(100, 100, 'l2'));
    mkdirSync(join(lib, 'Scraped'));
    writeFileSync(join(lib, 'Scraped', 'Chapter 1.cbz'), cbz('s1', 1, { series: 'Scraped Title', number: 1, age: 'Adults Only 18+' }));
    writeJson(
      join(lib, 'Scraped', 'manhua.json'),
      sidecar({ title: 'From the Sidecar', scraperId: 77, chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 700 }] }),
    );
    mkdirSync(join(lib, '@eaDir', 'x'), { recursive: true });
    writeFileSync(join(lib, '@eaDir', 'x', 'a.png'), png(1, 1));
    mkdirSync(join(lib, '.hidden'));
    mkdirSync(join(lib, 'notes'));
    writeFileSync(join(lib, 'notes', 'readme.txt'), 'hi');
    r = await readerServer({ lib, legacyIds: false });
    const { admin } = await twoUsers(r);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    const all = (await r.call('GET', '/api/library?all=true', { token: admin })).body;
    assert.deepEqual(titles(all), ['Bare Series', 'From the Sidecar', 'Loose Pages']);
    // no ids from before 1.0.0 to keep: ManhuaScraper's ids are not used
    assert.ok(all.every((s: { id: number }) => s.id < 10));
    const bare = (await r.call('GET', `/api/series/${all[0].id}`, { token: admin })).body;
    assert.deepEqual(
      bare.chapter_list.map((c: { number: number; pages: number }) => [c.number, c.pages]),
      [
        [1, 2],
        [3, 3],
      ],
    );
    const loose = (await r.call('GET', `/api/series/${all[2].id}`, { token: admin })).body;
    assert.equal(loose.chapter_list.length, 1);
    const ch = (await r.call('GET', `/api/chapters/${loose.chapter_list[0].id}`, { token: admin })).body;
    assert.equal(ch.pages.length, 2);
    // 18+ from ComicInfo.xml's age rating
    assert.equal(all[1].adult, true);
    const status = (await r.call('GET', '/api/admin/library', { token: admin })).body;
    assert.deepEqual([status.counts.series, status.counts.chapters, status.counts.with_sidecar], [3, 4, 1]);
  });

  test('cards say when the newest chapter came out, by the chapters own dates (1.14.0)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    // downloaded today, all of it years old; the dates as ManhuaScraper writes them (a day), not in order
    mkdirSync(join(lib, 'Old Series'));
    for (const n of [1, 2, 3]) writeFileSync(join(lib, 'Old Series', `Chapter ${n}.cbz`), cbz(`o${n}`, 1));
    writeJson(
      join(lib, 'Old Series', 'manhua.json'),
      sidecar({
        title: 'Old Series',
        chapters: [
          { file: 'Chapter 1.cbz', number: 1, published_at: '2018-03-04' },
          { file: 'Chapter 2.cbz', number: 2, published_at: '2019-06-30' },
          { file: 'Chapter 3.cbz', number: 3, published_at: '2019-06-02' },
        ],
      }),
    );
    // a full time, and a chapter whose date is no date
    mkdirSync(join(lib, 'Running'));
    for (const n of [1, 2]) writeFileSync(join(lib, 'Running', `Chapter ${n}.cbz`), cbz(`r${n}`, 1));
    writeJson(
      join(lib, 'Running', 'manhua.json'),
      sidecar({
        title: 'Running',
        chapters: [
          { file: 'Chapter 1.cbz', number: 1, published_at: '2026-12-07T09:30:00+00:00' },
          { file: 'Chapter 2.cbz', number: 2, published_at: 'soon' },
        ],
      }),
    );
    // files without manhua.json or ComicInfo.xml say nothing
    mkdirSync(join(lib, 'Bare'));
    writeFileSync(join(lib, 'Bare', 'Ch 1.cbz'), cbz('b1', 1));
    r = await readerServer({ lib, legacyIds: false });
    const { admin } = await twoUsers(r);
    type Card = { title: string; released_at: string | null; updated_at: string | null; released_chapter: string | null; arrived_chapter: string | null };
    const cards = (await r.call('GET', '/api/library', { token: admin })).body as Card[];
    assert.deepEqual(
      cards.map((c) => [c.title, c.released_at]),
      [
        ['Bare', null],
        ['Old Series', '2019-06-30'],
        ['Running', '2026-12-07T09:30:00+00:00'],
      ],
    );
    // when they arrived is something else: all of them just now
    assert.ok(cards.every((c) => c.updated_at && Date.now() - Date.parse(c.updated_at) < 60_000));
    // which chapter came out last (not always the highest number), and which arrived last (1.17.0)
    assert.deepEqual(
      cards.map((c) => [c.released_chapter, c.arrived_chapter]),
      [
        [null, 'Chapter 1'],
        ['Chapter 2', 'Chapter 3'],
        ['Chapter 1', 'Chapter 2'],
      ],
    );
  });

  test('gone, back again, renamed: the ids stay', async () => {
    r = await readerServer();
    const { admin, reader } = await twoUsers(r);
    await r.call('PUT', '/api/progress/31', { token: reader, body: { page: 2 } });
    // a chapter file goes away and comes back
    renameSync(join(r.lib, 'Tower of Tests', 'Chapter 2.cbz'), join(r.lib, 'Chapter 2.bak'));
    await r.app.library.scan();
    assert.equal((await r.call('GET', '/api/chapters/31', { token: reader })).status, 404);
    renameSync(join(r.lib, 'Chapter 2.bak'), join(r.lib, 'Tower of Tests', 'Chapter 2.cbz'));
    await r.app.library.scan();
    assert.equal((await r.call('GET', '/api/chapters/31', { token: reader })).body.progress.page, 2);
    // a chapter file renamed: same pages, same id
    renameSync(join(r.lib, 'Tower of Tests', 'Chapter 2.cbz'), join(r.lib, 'Tower of Tests', 'Tower of Tests - Chapter 002.cbz'));
    await r.app.library.scan();
    let tower = (await r.call('GET', '/api/series/3', { token: reader })).body;
    assert.deepEqual(
      tower.chapter_list.map((c: { id: number }) => c.id),
      [30, 31, 32],
    );
    // the folder renamed: manhua.json says it is the same series
    renameSync(join(r.lib, 'Tower of Tests'), join(r.lib, 'Tower of Tests (2024)'));
    await r.app.library.scan();
    tower = (await r.call('GET', '/api/series/3', { token: reader })).body;
    assert.equal(tower.title, 'Tower of Tests');
    assert.equal(tower.chapter_list[1].progress.page, 2);
    // a series folder removed: hidden
    rmSync(join(r.lib, 'Paged Saga'), { recursive: true });
    await r.app.library.scan();
    assert.deepEqual(titles((await r.call('GET', '/api/library', { token: admin })).body), ['Tower of Tests']);
  });

  test('scanned before manhua.json was there: the old ids come back once it is', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'Late Sidecar'));
    for (const n of [1, 2]) writeFileSync(join(lib, 'Late Sidecar', `Chapter ${n}.cbz`), cbz(`late${n}`, 2));
    r = await readerServer({ lib });
    const { admin } = await twoUsers(r);
    let s = (await r.call('GET', '/api/library', { token: admin })).body[0];
    assert.ok(s.id > 1_000_000);
    writeJson(
      join(lib, 'Late Sidecar', 'manhua.json'),
      sidecar({
        title: 'Late Sidecar',
        scraperId: 12,
        chapters: [
          { file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 120 },
          { file: 'Chapter 2.cbz', number: 2, scraper_chapter_id: 121 },
        ],
      }),
    );
    await r.app.library.scan();
    s = (await r.call('GET', '/api/series/12', { token: admin })).body;
    assert.deepEqual(
      s.chapter_list.map((c: { id: number }) => c.id),
      [120, 121],
    );
  });

  test('old ids coming back carry the people of the series along (a credit used to fail the scan)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'Late Credits'));
    for (const n of [1, 2])
      writeFileSync(join(lib, 'Late Credits', `Chapter ${n}.cbz`), cbz(`lc${n}`, 2, { series: 'Late Credits', number: n, writer: 'Han Jae-won' }));
    r = await readerServer({ lib });
    const { admin } = await twoUsers(r);
    const first = (await r.call('GET', '/api/library', { token: admin })).body[0];
    const db = r.app.db;
    const credited = () =>
      db
        .prepare('SELECT series_id FROM series_people')
        .all()
        .map((x) => (x as { series_id: number }).series_id);
    assert.deepEqual(credited(), [first.id]);
    writeJson(
      join(lib, 'Late Credits', 'manhua.json'),
      sidecar({
        title: 'Late Credits',
        scraperId: 13,
        chapters: [
          { file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 130 },
          { file: 'Chapter 2.cbz', number: 2, scraper_chapter_id: 131 },
        ],
      }),
    );
    const status = await r.app.library.scan();
    assert.equal(status.error, null);
    const s = (await r.call('GET', '/api/series/13', { token: admin })).body;
    assert.equal(s.title, 'Late Credits');
    assert.deepEqual(credited(), [13]);
    assert.deepEqual(r.app.people.idsForSeries(13).length, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });

  test('a long scan lets the server answer in between', async () => {
    const s = (r = await readerServer({ scan: false }));
    const scan = s.app.library.scan();
    let busyBetween = false;
    setImmediate(() => (busyBetween = s.app.library.busy));
    await scan;
    assert.equal(busyBetween, true, 'the scan should give way between chapter files');
    assert.equal(s.app.library.busy, false);
  });

  test('async scan yields inside large folders and preserves unchanged/changed/gone/sidecar/loose semantics (1.52.2)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-async-scan-'));
    // A single folder with > 64 chapters so intra-folder breather() fires during listing/stat
    mkdirSync(join(lib, 'Long Run'));
    for (let n = 1; n <= 75; n++) writeFileSync(join(lib, 'Long Run', `Chapter ${n}.cbz`), cbz(`lr-${n}`, 1));
    writeJson(
      join(lib, 'Long Run', 'manhua.json'),
      sidecar({ title: 'Long Run', chapters: [{ file: 'Chapter 1.cbz', number: 1, title: 'Pilot' }] }),
    );
    mkdirSync(join(lib, 'Loose Art'));
    writeFileSync(join(lib, 'Loose Art', '01.png'), png(80, 120, 'la1'));
    writeFileSync(join(lib, 'Loose Art', '02.png'), png(80, 120, 'la2'));
    mkdirSync(join(lib, 'Dir Chapters', 'Chapter 1'), { recursive: true });
    writeFileSync(join(lib, 'Dir Chapters', 'Chapter 1', '01.png'), png(90, 110, 'dc1'));

    r = await readerServer({ lib, legacyIds: false, scan: false });
    let ticks = 0;
    const scan1 = r.app.library.scan();
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (r!.app.library.busy) {
          ticks++;
          setImmediate(tick);
        } else {
          resolve();
        }
      };
      setImmediate(tick);
    });
    const st1 = await scan1;
    assert.ok(ticks >= 2, `expected multiple event-loop turns during async folder scan, got ${ticks}`);
    assert.equal(st1.error, null);
    assert.equal(st1.changed, 3);

    // Unchanged re-scan detects 0 changes (signatures match) AND still yields during the single large folder's listing/stat pass
    let unchangedTicks = 0;
    const scan2 = r.app.library.scan([`${r.app.library.comicLibraries()[0].id}/Long Run`]);
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (r!.app.library.busy) {
          unchangedTicks++;
          setImmediate(tick);
        } else {
          resolve();
        }
      };
      setImmediate(tick);
    });
    const st2 = await scan2;
    assert.ok(unchangedTicks >= 2, `expected event-loop yields during unchanged single-folder stat loop, got ${unchangedTicks}`);
    assert.equal(st2.error, null);
    assert.equal(st2.changed, 0);

    // Adding a chapter + removing a series updates only what changed
    writeFileSync(join(lib, 'Long Run', 'Chapter 76.cbz'), cbz('lr-76', 2));
    rmSync(join(lib, 'Loose Art'), { recursive: true });
    const st3 = await r.app.library.scan();
    assert.equal(st3.error, null);
    assert.equal(st3.changed, 2);
    const all = r.app.library.allSeries();
    assert.deepEqual(titles(all), ['Dir Chapters', 'Long Run']);
    const longRun = all.find((s) => s.title === 'Long Run')!;
    assert.equal(longRun.chapter_list.length, 76);
    assert.equal(longRun.chapter_list[0].title, 'Pilot');
    assert.equal(longRun.chapter_list[75].pages, 2);
  });

  test('allSeriesIds(), coverStampAsync() and coverAsync() match sync cover helpers across folder, CBZ, dir, and missing covers (1.52.2)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-async-cover-'));
    const coverBytes = png(120, 180, 'folder-cover');
    mkdirSync(join(lib, 'With Cover'));
    writeFileSync(join(lib, 'With Cover', 'cover.png'), coverBytes);
    writeFileSync(join(lib, 'With Cover', 'Chapter 1.cbz'), cbz('wc1', 1));

    const cbzFirstBytes = png(140, 200, 'cbz-first');
    mkdirSync(join(lib, 'From CBZ'));
    writeFileSync(join(lib, 'From CBZ', 'Chapter 2.cbz'), cbz('fc2', 1));
    writeFileSync(join(lib, 'From CBZ', 'Chapter 1.cbz'), zip([{ name: '001.png', data: cbzFirstBytes }]));

    const dirFirstBytes = png(130, 190, 'dir-first');
    mkdirSync(join(lib, 'From Dir', 'Chapter 1'), { recursive: true });
    writeFileSync(join(lib, 'From Dir', 'Chapter 1', '001.png'), dirFirstBytes);

    mkdirSync(join(lib, 'Empty Sidecar'));
    writeJson(join(lib, 'Empty Sidecar', 'manhua.json'), sidecar({ title: 'Empty Sidecar' }));

    r = await readerServer({ lib, legacyIds: false });
    const all = r.app.library.allSeries();
    assert.deepEqual(
      r.app.library.allSeriesIds().sort((a, b) => a - b),
      all.map((s) => s.id).sort((a, b) => a - b),
    );

    const byTitle = new Map(all.map((s) => [s.title, s.id]));
    const withCoverId = byTitle.get('With Cover')!;
    const fromCbzId = byTitle.get('From CBZ')!;
    const fromDirId = byTitle.get('From Dir')!;
    const emptyId = byTitle.get('Empty Sidecar')!;

    for (const id of [withCoverId, fromCbzId, fromDirId, emptyId]) {
      assert.deepEqual(await r.app.library.coverStampAsync(id), r.app.library.coverStamp(id));
    }

    const gotFolder = await r.app.library.coverAsync(withCoverId);
    assert.ok(gotFolder);
    assert.equal(gotFolder.name, 'cover.png');
    assert.deepEqual(gotFolder.data, coverBytes);

    const gotCbz = await r.app.library.coverAsync(fromCbzId);
    assert.ok(gotCbz);
    assert.equal(gotCbz.name, '001.png');
    assert.deepEqual(gotCbz.data, cbzFirstBytes);

    const gotDir = await r.app.library.coverAsync(fromDirId);
    assert.ok(gotDir);
    assert.equal(gotDir.name, '001.png');
    assert.deepEqual(gotDir.data, dirFirstBytes);

    assert.equal(await r.app.library.coverStampAsync(emptyId), null);
    assert.equal(await r.app.library.coverAsync(emptyId), null);
    assert.equal(await r.app.library.coverStampAsync(999999), null);
    assert.equal(await r.app.library.coverAsync(999999), null);

    // Deleted cover file returns null instead of throwing
    rmSync(join(lib, 'With Cover', 'cover.png'));
    assert.equal(await r.app.library.coverStampAsync(withCoverId), null);
    assert.equal(await r.app.library.coverAsync(withCoverId), null);
  });

  test('the download webhook scans the folder it names', async () => {
    r = await readerServer();
    const { admin } = await twoUsers(r);
    const settings = (await r.call('GET', '/api/settings', { token: admin })).body;
    assert.match(settings.library_hook.url, /\/api\/library\/changed$/);
    const secret = settings.library_hook.secret;
    assert.ok(secret.length >= 20);
    writeFileSync(join(r.lib, 'Paged Saga', 'Chapter 3.cbz'), cbz('ps3', 3));
    const body = {
      event: 'chapter.downloaded',
      series: { id: 2, title: 'Paged Saga', folder: 'Paged Saga' },
      chapter: { id: 22, number: 3, file: 'Paged Saga/Chapter 3.cbz' },
    };
    assert.equal((await r.call('POST', '/api/library/changed', { body })).status, 401);
    assert.equal((await r.call('POST', '/api/library/changed', { body, token: 'wrong' })).status, 401);
    const ok = await r.call('POST', '/api/library/changed', { body, token: secret });
    assert.deepEqual(ok.body, { ok: true, scanning: 1 });
    await r.app.library.scan(); // wait for it
    const paged = (await r.call('GET', '/api/series/2', { token: admin })).body;
    assert.equal(paged.chapter_list.length, 3);
    // nothing outside the library
    const out = await r.call('POST', '/api/library/changed', { body: { series: { folder: '../..' } }, token: secret });
    assert.equal(out.body.scanning, 'all');
    // ManhuaScraper's latest releases folder: "@latest/<series>" is the series folder in whichever library holds it
    const latest = await r.call('POST', '/api/library/changed', {
      body: { series: { folder: '@latest/Paged Saga' }, chapter: { file: '@latest/Paged Saga/Chapter 3.cbz' } },
      token: secret,
    });
    assert.equal(latest.body.scanning, 1);
  });

  test('admins add and remove library folders', async () => {
    r = await readerServer({ lib: null });
    const { admin, reader } = await twoUsers(r);
    assert.equal((await r.call('POST', '/api/admin/libraries', { token: reader, body: { path: '/tmp' } })).status, 403);
    assert.equal((await r.call('POST', '/api/admin/libraries', { token: admin, body: { path: '/no/such/folder' } })).status, 400);
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'One'));
    writeFileSync(join(lib, 'One', 'Chapter 1.cbz'), cbz('one', 1));
    const added = await r.call('POST', '/api/admin/libraries', { token: admin, body: { path: lib } });
    assert.equal(added.body.libraries.length, 1);
    const scanned = await r.call('POST', '/api/admin/library/scan', { token: admin, body: { wait: true } });
    assert.equal(scanned.body.counts.series, 1);
    assert.deepEqual(titles((await r.call('GET', '/api/library', { token: admin })).body), ['One']);
    const one = (await r.call('GET', '/api/library', { token: admin })).body[0];
    await r.call('PUT', `/api/progress/${one.next.id}`, { token: admin, body: { page: 0 } });
    await r.call('DELETE', `/api/admin/libraries/${added.body.libraries[0].id}`, { token: admin });
    assert.deepEqual((await r.call('GET', '/api/library', { token: admin })).body, []);
    assert.deepEqual((await r.call('GET', '/api/admin/library', { token: admin })).body.libraries, []);
    // added back: the same ids, the progress is still there
    await r.call('POST', '/api/admin/libraries', { token: admin, body: { path: lib } });
    await r.call('POST', '/api/admin/library/scan', { token: admin, body: { wait: true } });
    const back = (await r.call('GET', '/api/library', { token: admin })).body[0];
    assert.equal(back.id, one.id);
    const page = (await r.call('GET', `/api/series/${back.id}`, { token: admin })).body;
    assert.deepEqual([page.chapter_list[0].id, page.chapter_list[0].progress?.completed], [one.next.id, true]);
  });

  test('transient measure() failure leaves sized = 0 so the next open retries and persists dimensions (1.52.1)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'Retry Measure'));
    const cbzPath = join(lib, 'Retry Measure', 'Chapter 1.cbz');
    writeFileSync(
      cbzPath,
      zip([
        { name: '001.png', data: png(320, 640, 'rm1') },
        { name: '002.png', data: png(320, 800, 'rm2') },
      ]),
    );
    r = await readerServer({ lib, legacyIds: false });
    const { reader } = await twoUsers(r);
    const series = (await r.call('GET', '/api/library', { token: reader })).body[0];
    const chId = series.next.id as number;
    const isSized = () => (r!.app.db.prepare('SELECT sized FROM lib_chapters WHERE id = ?').get(chId) as { sized: number }).sized;
    assert.equal(isSized(), 0);

    // Simulate a transient NAS I/O failure while opening the chapter for the first time
    const awayPath = `${cbzPath}.away`;
    renameSync(cbzPath, awayPath);
    const failed = await r.call('GET', `/api/chapters/${chId}`, { token: reader });
    assert.equal(failed.status, 200);
    assert.deepEqual(
      failed.body.pages.map((p: { width: number | null; height: number | null }) => [p.width, p.height]),
      [
        [null, null],
        [null, null],
      ],
    );
    assert.equal(isSized(), 0, 'failed measure() must not permanently set sized = 1');

    // Once the file is reachable again, the next chapter open measures and persists dimensions
    renameSync(awayPath, cbzPath);
    const recovered = await r.call('GET', `/api/chapters/${chId}`, { token: reader });
    assert.equal(recovered.status, 200);
    assert.deepEqual(
      recovered.body.pages.map((p: { width: number | null; height: number | null }) => [p.width, p.height]),
      [
        [320, 640],
        [320, 800],
      ],
    );
    assert.equal(isSized(), 1);
  });

  test('unreadable page headers do not lock sized = 1, while empty chapters mark sized = 1 (1.52.1)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    mkdirSync(join(lib, 'Bad Headers', 'Chapter 1'), { recursive: true });
    const pagePath = join(lib, 'Bad Headers', 'Chapter 1', '001.png');
    writeFileSync(pagePath, 'truncated or corrupt header');
    r = await readerServer({ lib, legacyIds: false });
    const { reader } = await twoUsers(r);
    const series = (await r.call('GET', '/api/library', { token: reader })).body[0];
    const chId = series.next.id as number;
    const isSized = (id: number) => (r!.app.db.prepare('SELECT sized FROM lib_chapters WHERE id = ?').get(id) as { sized: number }).sized;

    const first = await r.call('GET', `/api/chapters/${chId}`, { token: reader });
    assert.deepEqual([first.body.pages[0].width, first.body.pages[0].height], [null, null]);
    assert.equal(isSized(chId), 0, '0 measured pages must not lock sized = 1');

    // Repairing the page file lets the next open measure and persist
    writeFileSync(pagePath, png(240, 480, 'fixed'));
    const second = await r.call('GET', `/api/chapters/${chId}`, { token: reader });
    assert.deepEqual([second.body.pages[0].width, second.body.pages[0].height], [240, 480]);
    assert.equal(isSized(chId), 1);

    // An empty chapter (0 pages) still marks sized = 1 cleanly
    r.app.db.prepare("UPDATE lib_chapters SET pages = '[]', page_count = 0, sized = 0 WHERE id = ?").run(chId);
    const empty = r.app.library.chapter(chId);
    assert.deepEqual(empty?.page_list, []);
    assert.equal(isSized(chId), 1);
  });

  test('Library.chapter() measures >64 KB CBZ and >256 KB folder EXIF-rotated WebPs with true upright dimensions (1.52.1)', async () => {
    const exifOri6 = Buffer.from([
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
      0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]);
    const makeBigRotatedWebp = (w: number, h: number, payloadBytes: number): Buffer => {
      const vp8x = Buffer.alloc(18);
      vp8x.write('VP8X', 0, 'latin1');
      vp8x.writeUInt32LE(10, 4);
      vp8x[8] = 0x08;
      vp8x.writeUIntLE(w - 1, 12, 3);
      vp8x.writeUIntLE(h - 1, 15, 3);
      const vp8Hdr = Buffer.alloc(8);
      vp8Hdr.write('VP8 ', 0, 'latin1');
      vp8Hdr.writeUInt32LE(payloadBytes, 4);
      const exifHdr = Buffer.alloc(8);
      exifHdr.write('EXIF', 0, 'latin1');
      exifHdr.writeUInt32LE(exifOri6.length, 4);
      const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), vp8x, vp8Hdr, Buffer.alloc(payloadBytes), exifHdr, exifOri6]);
      const riff = Buffer.alloc(8);
      riff.write('RIFF', 0, 'latin1');
      riff.writeUInt32LE(body.length, 4);
      return Buffer.concat([riff, body]);
    };

    const lib = mkdtempSync(join(tmpdir(), 'mr-webp-exif-'));
    mkdirSync(join(lib, 'Rotated WebP', 'Chapter 2'), { recursive: true });
    // CBZ chapter: >64 KB orientation-6 WebP (raw 1800x600 -> upright 600x1800)
    const zipWebp = makeBigRotatedWebp(1800, 600, 72_000);
    assert.ok(zipWebp.length > 65_536);
    writeFileSync(join(lib, 'Rotated WebP', 'Chapter 1.cbz'), zip([{ name: '001.webp', data: zipWebp }]));
    // Folder chapter: >256 KB orientation-6 WebP (raw 2400x800 -> upright 800x2400)
    const dirWebp = makeBigRotatedWebp(2400, 800, 270_000);
    assert.ok(dirWebp.length > 262_144);
    writeFileSync(join(lib, 'Rotated WebP', 'Chapter 2', '001.webp'), dirWebp);

    r = await readerServer({ lib, legacyIds: false });
    const { reader } = await twoUsers(r);
    const series = (await r.call('GET', '/api/library', { token: reader })).body[0];
    const detail = (await r.call('GET', `/api/series/${series.id}`, { token: reader })).body;
    const ch1Id = detail.chapter_list[0].id as number;
    const ch2Id = detail.chapter_list[1].id as number;

    const ch1 = r.app.library.chapter(ch1Id);
    assert.ok(ch1);
    assert.deepEqual(
      ch1.page_list.map((p) => [p.width, p.height]),
      [[600, 1800]],
      'CBZ >64 KB EXIF-rotated WebP must fall back to full read and store upright dimensions',
    );
    const ch2 = r.app.library.chapter(ch2Id);
    assert.ok(ch2);
    assert.deepEqual(
      ch2.page_list.map((p) => [p.width, p.height]),
      [[800, 2400]],
      'Folder >256 KB EXIF-rotated WebP must fall back to full read and store upright dimensions',
    );
    const isSized = (id: number) => (r!.app.db.prepare('SELECT sized FROM lib_chapters WHERE id = ?').get(id) as { sized: number }).sized;
    assert.equal(isSized(ch1Id), 1);
    assert.equal(isSized(ch2Id), 1);
  });
});

describe('upgrading from 0.9.x', () => {
  test('reading state keyed by ManhuaScraper ids keeps pointing at the same chapters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mr-db-'));
    const path = join(dir, 'reader.db');
    const old = openDb(path, 5);
    const hash = await hashPassword('owner-pass', 1000);
    old
      .prepare("INSERT INTO users (id, username, password_hash, role, allow_adult, created_at) VALUES (1, 'owner', ?, 'admin', 1, '2026-12-01T00:00:00Z')")
      .run(hash);
    old
      .prepare(
        "INSERT INTO progress (user_id, chapter_id, series_id, page, pages, completed, updated_at) VALUES (1, 30, 3, 3, 4, 1, '2026-12-04T10:00:00Z'), (1, 31, 3, 1, 4, 0, '2026-12-05T10:00:00Z'), (1, 555, 55, 1, 4, 0, '2026-12-05T10:00:00Z')",
      )
      .run();
    old.prepare("INSERT INTO shelf (user_id, series_id, added_at) VALUES (1, 3, '2026-12-05T09:00:00Z')").run();
    old.close();
    const db = openDb(path);
    assert.ok(existsSync(`${path}.pre-1.0`)); // the 0.9.x database, to go back
    const floor = (k: string) => Number((db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string }).value);
    assert.deepEqual([floor('legacy_series_floor'), floor('legacy_chapter_floor')], [1_000_000, 10_000_000]);
    const lib = (await import('./fixtures.ts')).makeLibrary();
    mkdirSync(join(lib, 'New Here'));
    writeFileSync(join(lib, 'New Here', 'Chapter 1.cbz'), cbz('new1', 1));
    r = await readerServer({ db, lib, legacyIds: false });
    const token = (await r.call('POST', '/api/login', { body: { username: 'owner', password: 'owner-pass' } })).body.token;
    const tower = (await r.call('GET', '/api/series/3', { token })).body;
    assert.deepEqual(
      tower.chapter_list.map((c: { progress: { page: number } | null }) => c.progress?.page ?? null),
      [3, 1, null],
    );
    assert.equal(tower.in_library, true);
    assert.equal(tower.next.id, 31);
    const fresh = (await r.call('GET', '/api/library', { token })).body.find((s: { title: string }) => s.title === 'New Here');
    assert.ok(fresh.id > 1_000_000);
    assert.equal((await r.call('GET', '/api/admin/library', { token })).body.counts.orphan_progress, 1); // series 55 is not in the folder
  });
});

describe('metadata', () => {
  test('folders without manhua.json are matched by title; the rest wait for an admin', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-lib-'));
    for (const name of ['Lone Folder', 'Unknown Thing']) {
      mkdirSync(join(lib, name));
      writeFileSync(join(lib, name, 'Chapter 1.cbz'), cbz(name, 1));
    }
    r = await readerServer({ lib, metadataUrls: meta.urls });
    const { admin, reader } = await twoUsers(r);
    await r.app.metadata.run();
    const all = (await r.call('GET', '/api/library', { token: admin })).body;
    const lone = all.find((s: { title: string }) => s.title === 'Lone Folder');
    assert.equal(lone.type, 'Manhua');
    assert.match(lone.poster, /\/art\/poster\?v=/);
    const unknown = all.find((s: { title: string }) => s.title === 'Unknown Thing');
    const todo = (await r.call('GET', '/api/admin/matches', { token: admin })).body;
    assert.deepEqual(
      todo.map((x: { series_id: number }) => x.series_id),
      [unknown.id],
    );
    assert.equal((await r.call('GET', '/api/admin/matches', { token: reader })).status, 403);
    // an admin searches and picks
    const found = (await r.call('GET', `/api/series/${unknown.id}/match?q=lone`, { token: admin })).body;
    assert.equal(found.candidates[0].id, 60001);
    const set = await r.call('PUT', `/api/series/${unknown.id}/match`, { token: admin, body: { mangaupdates: 60001 } });
    assert.equal(set.body.metadata, 'ready');
    const page = (await r.call('GET', `/api/series/${unknown.id}`, { token: admin })).body;
    assert.equal(page.description, 'Found by its title');
    assert.deepEqual((await r.call('GET', '/api/admin/matches', { token: admin })).body, []);
    // no match at all, then automatic again
    await r.call('PUT', `/api/series/${lone.id}/match`, { token: admin, body: { none: true } });
    assert.equal((await r.call('GET', `/api/series/${lone.id}`, { token: admin })).body.description, null);
    await r.call('PUT', `/api/series/${lone.id}/match`, { token: admin, body: { auto: true } });
    assert.equal((await r.call('GET', `/api/series/${lone.id}`, { token: admin })).body.description, 'Found by its title');
    // 18+ by hand
    await r.call('PUT', `/api/series/${lone.id}/adult`, { token: admin, body: { adult: true } });
    assert.equal((await r.call('GET', `/api/series/${lone.id}`, { token: reader })).status, 404);
    // metadata off
    await r.call('PUT', '/api/settings', { token: admin, body: { metadata: false } });
    assert.equal((await r.call('GET', `/api/series/${unknown.id}`, { token: admin })).body.metadata, 'off');
  });

  test('a site that fails does not lose what was found before', async () => {
    r = await readerServer({ metadataUrls: meta.urls });
    const { admin } = await twoUsers(r);
    await r.app.metadata.run();
    const before = (await r.call('GET', '/api/series/3', { token: admin })).body.description;
    r.app.metadata.urls = { anilist: 'http://127.0.0.1:1', mangaupdates: 'http://127.0.0.1:1', mangadex: 'http://127.0.0.1:1' };
    await r.app.metadata.refresh(3);
    assert.equal((await r.call('GET', '/api/series/3', { token: admin })).body.description, before);
    assert.match(r.app.metadata.row(3)!.error ?? '', /can't reach/);
  });

  test('side stories: placed after the ending with their reading places, and an admin decides by hand (1.47.0)', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-side-'));
    mkdirSync(join(lib, 'Ended'));
    const chapters = [1, 2, 3, 1.1, 2.1].map((n) => ({ file: `Ended - Ch. ${n}.cbz`, number: n, title: n % 1 ? `Side Story ${Math.floor(n)}` : null }));
    for (const c of chapters) writeFileSync(join(lib, 'Ended', c.file), cbz(`e${c.number}`, 2));
    writeJson(join(lib, 'Ended', 'manhua.json'), sidecar({ title: 'Ended', chapters }));
    const r = await readerServer({ lib, legacyIds: false });
    const { admin, reader } = await twoUsers(r);
    type Ch = { id: number; label: string; aside?: boolean; progress: { completed: boolean } | null };
    const sid = (await r.call('GET', '/api/library', { token: admin })).body[0].id;
    const list = async () => (await r.call('GET', `/api/series/${sid}`, { token: reader })).body.chapter_list as Ch[];
    let now = await list();
    assert.deepEqual(now.map((c) => c.label), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Side Story 1', 'Side Story 2']);
    const side = now[3];
    await r.call('POST', '/api/progress', { token: reader, body: { chapter_ids: [side.id], read: true } });
    assert.equal((await r.call('PUT', `/api/chapters/${side.id}/side`, { token: reader, body: { side: false } })).status, 403);
    assert.equal((await r.call('PUT', `/api/chapters/${side.id}/side`, { token: admin, body: { side: false } })).status, 200);
    now = await list();
    assert.equal(now[1].id, side.id);
    assert.equal(now[1].label, 'Chapter 1.1');
    assert.equal(now[1].progress?.completed, true, 'the finished mark stays with the chapter');
    await r.call('PUT', `/api/chapters/${side.id}/side`, { token: admin, body: { side: null } });
    now = await list();
    assert.deepEqual([now[3].id, now[3].aside, now[3].progress?.completed], [side.id, true, true]);
    await r.close();
  });
});

test('dates of a scan are not the days a series came out (1.50.0)', () => {
  assert.equal(datesAreUploads('completed', 1992, '2026-12-20'), true, 'a manga of 1992 scanned last week');
  assert.equal(datesAreUploads('completed', 2015, '2015-04-01'), false, 'ran for years and has its own dates');
  assert.equal(datesAreUploads('ongoing', 1997, '2018-01-01'), false, 'still runs: its newest chapter is new');
  assert.equal(datesAreUploads('unknown', 2021, '2026-01-01'), false);
  assert.equal(datesAreUploads('unknown', 1992, '2026-01-01'), true);
  assert.equal(datesAreUploads('completed', null, '2026-01-01'), false);
});
