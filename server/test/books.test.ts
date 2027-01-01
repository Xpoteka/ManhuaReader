/** 1.6.0: book libraries (ebooks and audiobooks), their files, places, shelves, and the optional Chaptarr. */
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, describe, mock, test } from 'node:test';

import { parseAbsJson, parseOpf, readEpub, readPdf } from '../ebook.ts';
import { probeAudio } from '../media.ts';
import { epub, m4b, makeBookLibrary, mp3, pdf } from './bookfixtures.ts';
import { png } from './fixtures.ts';
import { CHAPTARR_KEY, type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader | null = null;
afterEach(async () => {
  await r?.close();
  r = null;
});

function tmp(name: string, data: Buffer): string {
  const p = join(mkdtempSync(join(tmpdir(), 'mr-b-')), name);
  writeFileSync(p, data);
  return p;
}

describe('book files', () => {
  test('EPUB: package details and the cover', () => {
    const p = tmp(
      'x.epub',
      epub({ title: 'T & T', author: 'A. Writer', description: 'Hello <b>there</b>', series: 'S', index: 2.5, subjects: ['Fantasy'], date: '2021-05-01' }),
    );
    const e = readEpub(p);
    assert.equal(e.facts.title, 'T & T');
    assert.deepEqual(e.facts.authors, ['A. Writer']);
    assert.equal(e.facts.series, 'S');
    assert.equal(e.facts.series_index, 2.5);
    assert.equal(e.facts.year, '2021');
    assert.equal(e.facts.isbn, '9780000000001');
    assert.match(e.facts.description!, /Hello there/);
    assert.equal(e.cover, 'OEBPS/images/cover.png');
  });

  test('OPF (Calibre) and Audiobookshelf metadata.json', () => {
    const opf = parseOpf(`<package><metadata><dc:title>X</dc:title><dc:creator opf:role="aut">A</dc:creator><dc:creator opf:role="nrt">N</dc:creator>
      <meta name="calibre:series" content="Saga"/><meta name="calibre:series_index" content="4"/></metadata></package>`);
    assert.deepEqual([opf.title, opf.authors, opf.narrators, opf.series, opf.series_index], ['X', ['A'], ['N'], 'Saga', 4]);
    const abs = parseAbsJson(JSON.stringify({ title: 'Y', authors: ['B'], narrators: ['M'], series: ['Saga #3'], publishedYear: '2019', explicit: true }));
    assert.deepEqual([abs.title, abs.authors, abs.narrators, abs.series, abs.series_index, abs.year, abs.adult], ['Y', ['B'], ['M'], 'Saga', 3, '2019', true]);
  });

  test('PDF: pages and title', () => {
    const f = readPdf(tmp('a.pdf', pdf(7, 'Seven')));
    assert.equal(f.pages, 7);
    assert.equal(f.title, 'Seven');
  });

  test('MP3: ID3 tags and the length from the Info frame', () => {
    const p = probeAudio(tmp('a.mp3', mp3(10, { title: 'One', album: 'Book', artist: 'Au', track: '3' })));
    assert.equal(p.tags.title, 'One');
    assert.equal(p.tags.album, 'Book');
    assert.equal(p.tags.track, 3);
    assert.ok(Math.abs(p.duration! - 10) < 0.1, String(p.duration));
  });

  test('M4B: length, tags, chapters and the cover', () => {
    const cover = png(10, 10, 'c');
    const p = probeAudio(
      tmp(
        'a.m4b',
        m4b({
          seconds: 7200,
          title: 'Big',
          author: 'Au',
          narrator: 'Na',
          chapters: [
            { title: 'One', start: 0 },
            { title: 'Two', start: 3600 },
          ],
          cover,
        }),
      ),
    );
    assert.equal(p.duration, 7200);
    assert.equal(p.tags.album, 'Big');
    assert.equal(p.tags.composer, 'Na');
    assert.deepEqual(p.chapters, [
      { title: 'One', start: 0 },
      { title: 'Two', start: 3600 },
    ]);
    assert.ok(p.picture && p.picture.length === cover.length && p.picture.type === 'image/png');
  });
});

describe('book library', () => {
  test('finds ebooks and audiobooks in Chaptarr folders, with details', async () => {
    const books = makeBookLibrary();
    r = await readerServer({ lib: null, books });
    const { admin } = await twoUsers(r);
    const me = await r.call('GET', '/api/me', { token: admin });
    // the 18+ ebook is left out (the server hides 18+ unless an account shows it)
    assert.deepEqual(me.body.books, { ebooks: 3, audiobooks: 3 });
    const list = (await r.call('GET', '/api/books', { token: admin })).body as any[];
    const byTitle = new Map(list.map((b) => [`${b.kind}:${b.title}`, b]));
    // the EPUB's own title wins over its scene file name; the folder gives nothing better
    const parade = byTitle.get('ebook:A Parade of Horribles');
    assert.ok(parade, JSON.stringify([...byTitle.keys()]));
    assert.deepEqual([parade.authors, parade.series, parade.series_index, parade.format], [['Matt Dinniman'], 'Dungeon Crawler Carl', 8, 'epub']);
    assert.ok(parade.cover);
    // an EPUB and a MOBI with the same name are one book; no cover anywhere
    const cookbook = byTitle.get("ebook:The Dungeon Anarchist's Cookbook");
    assert.equal(cookbook.cover, null);
    const detail = (await r.call('GET', `/api/books/${cookbook.id}`, { token: admin })).body;
    assert.deepEqual(
      detail.files.map((f: { format: string }) => f.format),
      ['epub', 'mobi'],
    );
    // the PDF: its folder's year, its own title
    const manual = byTitle.get('ebook:The Manual');
    assert.deepEqual([manual.pages, manual.year, manual.format, manual.authors], [4, '2020', 'pdf', ['Pat Doc']]);
    // the M4B: album as the title, the composer as narrator, chapters, length
    const audio = byTitle.get('audiobook:A Parade of Horribles');
    assert.deepEqual([audio.narrators, audio.duration], [['Jeff Hays'], 72125]);
    const ad = (await r.call('GET', `/api/books/${audio.id}`, { token: admin })).body;
    assert.deepEqual(
      ad.chapters.map((c: { title: string; start: number }) => [c.title, c.start]),
      [
        ['Opening Credits', 0],
        ['Chapter 1', 30],
        ['Chapter 2', 2400.5],
      ],
    );
    // the same book as an ebook
    assert.deepEqual(
      ad.other_formats.map((o: { id: number }) => o.id),
      [parade.id],
    );
    // three MP3s: one book, chapters by file, in track order, lengths added up
    const doom = byTitle.get("audiobook:Carl's Doomsday Scenario");
    const dd = (await r.call('GET', `/api/books/${doom.id}`, { token: admin })).body;
    assert.deepEqual(
      dd.chapters.map((c: { title: string; file: number }) => [c.title, c.file]),
      [
        ['Kapitel 1', 0],
        ['Kapitel 2', 1],
        ['Kapitel 3', 2],
      ],
    );
    assert.ok(Math.abs(dd.chapters[1].start - 5) < 0.1);
    assert.ok(Math.abs(doom.duration - 18) < 0.2, String(doom.duration));
    assert.deepEqual(doom.narrators, ['Stefan Kaminski']);
    // disc folders: one book of two files, cover.png next to it
    const discs = byTitle.get('audiobook:Two Discs');
    const td = (await r.call('GET', `/api/books/${discs.id}`, { token: admin })).body;
    assert.deepEqual(
      td.files.map((f: { name: string }) => f.name),
      ['01.mp3', '01.mp3'],
    );
    assert.equal(td.chapters.length, 2);
    const cover = await fetch(`${r.url}${discs.cover}?token=${admin}`);
    assert.equal(cover.headers.get('content-type'), 'image/png');
    // the M4B's embedded cover, and the EPUB's
    for (const b of [audio, parade]) {
      const c: Response = await fetch(`${r.url}${b.cover}`, { headers: { Authorization: `Bearer ${admin}` } });
      assert.equal(c.status, 200);
      assert.equal(c.headers.get('content-type'), 'image/png');
    }
    // filters
    const ebooks = (await r.call('GET', '/api/books?kind=ebook', { token: admin })).body as any[];
    assert.equal(ebooks.length, 3);
  });

  test('18+ books are hidden from accounts that hide 18+', async () => {
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { admin, reader } = await twoUsers(r);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    const night = ((await r.call('GET', '/api/books', { token: admin })).body as any[]).find((b) => b.title === 'Night Pages');
    assert.equal(night.adult, true);
    const seen = (await r.call('GET', '/api/books', { token: reader })).body as any[];
    assert.ok(!seen.some((b) => b.title === 'Night Pages'));
    assert.equal((await r.call('GET', `/api/books/${night.id}`, { token: reader })).status, 404);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.books.ebooks, 3);
    assert.equal((await r.call('GET', '/api/me', { token: admin })).body.books.ebooks, 4);
  });

  test('files stream with Range; downloads have a name', async () => {
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { reader } = await twoUsers(r);
    const doom = ((await r.call('GET', '/api/books?kind=audiobook', { token: reader })).body as any[]).find((b) => b.title.startsWith('Carl'));
    const whole = await fetch(`${r.url}/api/books/${doom.id}/files/1?token=${reader}`);
    const size = Number(whole.headers.get('content-length'));
    assert.equal(whole.headers.get('content-type'), 'audio/mpeg');
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    await whole.arrayBuffer();
    const part = await fetch(`${r.url}/api/books/${doom.id}/files/1?token=${reader}`, { headers: { Range: 'bytes=100-199' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 100-199/${size}`);
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    const tail = await fetch(`${r.url}/api/books/${doom.id}/files/1?token=${reader}`, { headers: { Range: 'bytes=-10' } });
    assert.equal(tail.headers.get('content-range'), `bytes ${size - 10}-${size - 1}/${size}`);
    await tail.arrayBuffer();
    const bad = await fetch(`${r.url}/api/books/${doom.id}/files/1?token=${reader}`, { headers: { Range: `bytes=${size + 5}-` } });
    assert.equal(bad.status, 416);
    const dl = await fetch(`${r.url}/api/books/${doom.id}/files/0?download=1&token=${reader}`);
    assert.match(dl.headers.get('content-disposition') ?? '', /attachment; filename\*=UTF-8''Carl/);
    await dl.arrayBuffer();
    const liteAudio = await fetch(`${r.url}/api/books/${doom.id}/files/1?lite=1&token=${reader}`);
    assert.equal(liteAudio.status, 200);
    assert.equal(liteAudio.headers.get('accept-ranges'), 'bytes');
    assert.match(liteAudio.headers.get('content-type') ?? '', /^audio\/(ogg|mpeg)$/);
    await liteAudio.arrayBuffer();
    assert.equal((await fetch(`${r.url}/api/books/${doom.id}/files/9?token=${reader}`)).status, 404);
  });

  test('saves in the same millisecond keep their order on the continue row', async () => {
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { reader } = await twoUsers(r);
    const list = (await r.call('GET', '/api/books', { token: reader })).body as any[];
    const book = list.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles');
    const audio = list.find((b) => b.kind === 'audiobook' && b.title === 'A Parade of Horribles');
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00.000Z') });
    try {
      for (const [first, second] of [
        [book, audio],
        [audio, book],
      ]) {
        await r.call('PUT', `/api/books/${first.id}/progress`, { token: reader, body: { fraction: 0.1 } });
        await r.call('PUT', `/api/books/${second.id}/progress`, { token: reader, body: { fraction: 0.2 } });
        const cont = (await r.call('GET', '/api/books/continue', { token: reader })).body as any[];
        assert.deepEqual(
          cont.map((b) => b.id),
          [second.id, first.id],
        );
      }
    } finally {
      mock.timers.reset();
    }
  });

  test('each account has its own place, shelf and finished books', async () => {
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { admin, reader } = await twoUsers(r);
    const list = (await r.call('GET', '/api/books', { token: reader })).body as any[];
    const book = list.find((b) => b.kind === 'ebook' && b.title === 'A Parade of Horribles');
    const audio = list.find((b) => b.kind === 'audiobook' && b.title === 'A Parade of Horribles');
    assert.equal((await r.call('PUT', `/api/books/${book.id}/progress`, { token: reader, body: { fraction: 2 } })).status, 400);
    const saved = await r.call('PUT', `/api/books/${book.id}/progress`, {
      token: reader,
      body: { position: { cfi: 'epubcfi(/6/4!/4/2/1:0)' }, fraction: 0.25 },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.position, { cfi: 'epubcfi(/6/4!/4/2/1:0)' });
    await r.call('PUT', `/api/books/${audio.id}/progress`, { token: reader, body: { position: { time: 4000 }, fraction: 0.05 } });
    // continue: the last touched first; the admin has nothing
    const cont = (await r.call('GET', '/api/books/continue', { token: reader })).body as any[];
    assert.deepEqual(
      cont.map((b) => b.id),
      [audio.id, book.id],
    );
    assert.deepEqual((await r.call('GET', '/api/books/continue?kind=ebook', { token: reader })).body.length, 1);
    assert.deepEqual((await r.call('GET', '/api/books/continue', { token: admin })).body, []);
    const detail = (await r.call('GET', `/api/books/${audio.id}`, { token: reader })).body;
    assert.deepEqual(detail.progress.position, { time: 4000 });
    // finished: off the continue row
    await r.call('PUT', `/api/books/${book.id}/progress`, { token: reader, body: { fraction: 1, completed: true } });
    assert.deepEqual(
      ((await r.call('GET', '/api/books/continue', { token: reader })).body as any[]).map((b) => b.id),
      [audio.id],
    );
    // start over
    await r.call('DELETE', `/api/books/${audio.id}/progress`, { token: reader });
    assert.equal((await r.call('GET', `/api/books/${audio.id}`, { token: reader })).body.progress, null);
    // shelf
    await r.call('PUT', `/api/books/${book.id}/shelf`, { token: reader });
    const mine = (await r.call('GET', '/api/books?scope=mine', { token: reader })).body as any[];
    assert.deepEqual(
      mine.map((b) => b.id),
      [book.id],
    );
    assert.equal(mine[0].in_library, true);
    assert.deepEqual((await r.call('GET', '/api/books?scope=mine', { token: admin })).body, []);
    await r.call('DELETE', `/api/books/${book.id}/shelf`, { token: reader });
    assert.deepEqual((await r.call('GET', '/api/books?scope=mine', { token: reader })).body, []);
  });

  test('a renamed folder keeps the book (and everyone’s place); a removed one hides it', async () => {
    const lib = makeBookLibrary();
    r = await readerServer({ lib: null, books: lib });
    const { reader } = await twoUsers(r);
    const pick = async () => ((await r!.call('GET', '/api/books', { token: reader })).body as any[]).find((b) => b.title === 'The Manual');
    const before = await pick();
    await r.call('PUT', `/api/books/${before.id}/progress`, { token: reader, body: { position: { page: 3 }, fraction: 0.75 } });
    renameSync(join(lib, 'Pat Doc/Manual (2020)'), join(lib, 'Pat Doc/The Manual (2020)'));
    await r.app.books.scan();
    const after = await pick();
    assert.equal(after.id, before.id);
    assert.equal(after.progress.fraction, 0.75);
    rmSync(join(lib, 'Pat Doc'), { recursive: true });
    await r.app.books.scan();
    assert.equal(await pick(), undefined);
  });

  test('async books.scan() yields during traversal and skips unchanged folders on rescan (1.52.2)', async () => {
    const lib = makeBookLibrary();
    r = await readerServer({ lib: null, books: lib, scan: false });
    let ticks = 0;
    const scan1 = r.app.books.scan();
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (r!.app.books.busy) {
          ticks++;
          setImmediate(tick);
        } else {
          resolve();
        }
      };
      setImmediate(tick);
    });
    const st1 = await scan1;
    assert.ok(ticks >= 2, `expected multiple event-loop turns during async book scan, got ${ticks}`);
    assert.equal(st1.error, null);
    assert.equal(st1.books, 7);
    assert.equal(st1.changed, 7);

    // Second scan with no filesystem changes reports 0 changed and still yields during async directory walk
    let unchangedTicks = 0;
    const scan2 = r.app.books.scan();
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (r!.app.books.busy) {
          unchangedTicks++;
          setImmediate(tick);
        } else {
          resolve();
        }
      };
      setImmediate(tick);
    });
    const st2 = await scan2;
    assert.ok(unchangedTicks >= 2, `expected multiple event-loop turns during unchanged async book walk, got ${unchangedTicks}`);
    assert.equal(st2.error, null);
    assert.equal(st2.books, 7);
    assert.equal(st2.changed, 0);
  });

  test('admins add book libraries; manhua scans leave them alone', async () => {
    r = await readerServer({ lib: null });
    const { admin, reader } = await twoUsers(r);
    const books = makeBookLibrary();
    assert.equal((await r.call('POST', '/api/admin/libraries', { token: admin, body: { path: books, kind: 'magazines' } })).status, 400);
    assert.equal((await r.call('POST', '/api/admin/libraries', { token: reader, body: { path: books, kind: 'books' } })).status, 403);
    const added = await r.call('POST', '/api/admin/libraries', { token: admin, body: { path: books, kind: 'books' } });
    assert.equal(added.status, 200);
    assert.equal(added.body.libraries[0].kind, 'books');
    await r.call('POST', '/api/admin/library/scan', { token: admin, body: { wait: true } });
    const status = (await r.call('GET', '/api/admin/library', { token: admin })).body;
    assert.equal(status.counts.series, 0);
    assert.equal(status.counts.audiobooks, 3);
    // Chaptarr's webhook: HTTP Basic with the secret as the password
    const secret = (await r.call('GET', '/api/settings', { token: admin })).body.library_hook.secret;
    const hook = await r.call('POST', '/api/library/changed', {
      headers: { Authorization: `Basic ${Buffer.from(`chaptarr:${secret}`).toString('base64')}` },
      body: { eventType: 'Download' },
    });
    assert.deepEqual(hook.body, { ok: true, scanning: 'books' });
    const wrong = await r.call('POST', '/api/library/changed', { headers: { Authorization: `Basic ${Buffer.from('x:nope').toString('base64')}` }, body: {} });
    assert.equal(wrong.status, 401);
    await r.call('DELETE', `/api/admin/libraries/${added.body.libraries[0].id}`, { token: admin });
    assert.deepEqual((await r.call('GET', '/api/books', { token: admin })).body, []);
  });
});

// ---------------------------------------------------------------------- Chaptarr

type FakeChaptarr = { url: string; calls: string[]; close: () => Promise<void> };

async function fakeChaptarr(): Promise<FakeChaptarr> {
  const calls: string[] = [];
  const cover = png(20, 30, 'chaptarr cover');
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    calls.push(url.pathname + url.search);
    const json = (d: unknown) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(d));
    };
    if (req.headers['x-api-key'] !== CHAPTARR_KEY) {
      res.writeHead(401);
      return res.end();
    }
    const p = url.pathname;
    if (p === '/api/v1/system/status') return json({ appName: 'Chaptarr', version: '0.9.1000.0' });
    if (p === '/api/v1/rootfolder')
      return json([
        { id: 1, path: '/audiobooks' },
        { id: 3, path: '/books' },
      ]);
    if (p === '/api/v1/author') return json([{ id: 1 }]);
    if (p === '/api/v1/book')
      return json([
        {
          id: 7,
          title: 'The Manual',
          authorTitle: 'doc, pat',
          overview: 'How to read a manual.',
          seriesTitle: 'Manuals #2',
          genres: ['Reference'],
          mediaType: 'ebook',
          releaseDate: '2020-01-02T00:00:00Z',
          images: [{ url: '/x' }],
        },
        { id: 47, title: "The Dungeon Anarchist's Cookbook", overview: 'Book three.', mediaType: 'ebook', images: [{ url: '/x' }] },
      ]);
    if (p === '/api/v1/bookfile' && url.searchParams.get('authorId') === '1')
      return json([
        { id: 1, bookId: 7, path: '/books/Pat Doc/Manual (2020)/manual.pdf', mediaType: 'ebook' },
        {
          id: 2,
          bookId: 47,
          path: "/books/Matt Dinniman/The Dungeon Anarchist's Cookbook/Matt Dinniman - [Dungeon Crawler Carl 03] - The Dungeon Anarchist's Cookbook (retail).epub",
        },
      ]);
    if (p === '/api/v1/calendar')
      return json([
        {
          id: 88,
          title: 'Crocodile',
          author: { authorName: 'Matt Dinniman' },
          seriesLabels: ['Dungeon Crawler Carl #9'],
          mediaType: 'ebook',
          releaseDate: '2027-03-01T00:00:00Z',
          images: [{ url: '/x' }],
        },
        {
          id: 47,
          title: 'Crocodile',
          author: { authorName: 'Matt Dinniman' },
          narratorNames: ['Jeff Hays'],
          mediaType: 'audiobook',
          releaseDate: '2027-03-01T00:00:00Z',
          images: [],
        },
      ]);
    const m = /^\/api\/v1\/MediaCover\/Books\/(\d+)\/cover\.jpg$/.exec(p);
    if (m && (m[1] === '47' || m[1] === '88')) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(cover);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}

describe('Chaptarr (optional)', () => {
  let fake: FakeChaptarr;
  after(async () => {
    await fake?.close();
  });

  test('adds details and covers by file path, and the upcoming books', async () => {
    fake = await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    const { admin, reader } = await twoUsers(r);
    const list = (await r.call('GET', '/api/books', { token: reader })).body as any[];
    const manual = list.find((b) => b.title === 'The Manual');
    const d = (await r.call('GET', `/api/books/${manual.id}`, { token: reader })).body;
    // the folder said nothing about these: Chaptarr did
    assert.equal(d.description, 'How to read a manual.');
    assert.deepEqual([d.series, d.series_index, d.genres], ['Manuals', 2, ['Reference']]);
    // a book without a cover of its own gets Chaptarr's (kept here)
    const cookbook = list.find((b) => b.title.startsWith('The Dungeon Anarchist'));
    assert.ok(cookbook.cover);
    const c = await fetch(`${r.url}${cookbook.cover}?token=${reader}`);
    assert.equal(c.status, 200);
    await c.arrayBuffer();
    const up = (await r.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01', { token: reader })).body;
    assert.equal(up.connected, true);
    assert.deepEqual(
      up.items.map((i: any) => [i.kind, i.title, i.series, i.release_date.slice(0, 10)]),
      [
        ['ebook', 'Crocodile', 'Dungeon Crawler Carl #9', '2027-03-01'],
        ['audiobook', 'Crocodile', null, '2027-03-01'],
      ],
    );
    const upCover = await fetch(`${r.url}/api/chaptarr/covers/88?token=${reader}`);
    assert.equal(upCover.status, 200);
    await upCover.arrayBuffer();
    // settings: key hidden, test button
    const s = (await r.call('GET', '/api/settings', { token: admin })).body;
    assert.equal(s.chaptarr_url, fake.url);
    assert.equal(s.chaptarr_api_key_set, true);
    assert.ok(!JSON.stringify(s).includes(CHAPTARR_KEY));
    const t = await r.call('POST', '/api/settings/chaptarr/test', { token: admin });
    assert.deepEqual(t.body, { ok: true, app: 'Chaptarr', version: '0.9.1000.0' });
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.chaptarr, true);
  });

  test('caches upcoming books (coalesced, SWR, fresh=1, warm, forget, 304)', async () => {
    fake ??= await fakeChaptarr();
    fake.calls.length = 0;
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    const { reader } = await twoUsers(r);
    const calCalls = () => fake.calls.filter((c) => c.startsWith('/api/v1/calendar')).length;
    assert.equal(calCalls(), 0);

    // Concurrent requests coalesce into one Chaptarr call
    const [a, b] = await Promise.all([
      r.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01', { token: reader }),
      r.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01', { token: reader }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(calCalls(), 1);

    // Cached hit + ETag 304
    const etag = a.headers.get('etag');
    assert.ok(etag);
    const notMod = await fetch(`${r.url}/api/books/upcoming?start=2027-01-01&end=2027-06-01`, {
      headers: { Authorization: `Bearer ${reader}`, 'If-None-Match': etag! },
    });
    assert.equal(notMod.status, 304);
    assert.equal(calCalls(), 1);

    // fresh=1 bypasses cache
    await r.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01&fresh=1', { token: reader });
    assert.equal(calCalls(), 2);

    // SWR refreshes in background while returning immediately
    r.app.chaptarr.upcomingFreshMs = 0;
    const swr = await r.call('GET', '/api/books/upcoming?start=2027-01-01&end=2027-06-01', { token: reader });
    assert.equal(swr.status, 200);
    await new Promise((ok) => setTimeout(ok, 40));
    assert.equal(calCalls(), 3);

    // forget() clears cache; warmUpcoming() pre-warms the standard window
    r.app.chaptarr.upcomingFreshMs = 300_000;
    r.app.chaptarr.forget();
    const now = Date.UTC(2026, 11, 18);
    await r.app.chaptarr.warmUpcoming(now);
    assert.equal(calCalls(), 4);
    const warmed = await r.call('GET', '/api/books/upcoming?start=2026-12-16&end=2027-04-17', { token: reader });
    assert.equal(warmed.status, 200);
    assert.equal(calCalls(), 4);
  });

  test('fails soft: a wrong key or no Chaptarr changes nothing', async () => {
    fake ??= await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { admin, reader } = await twoUsers(r);
    assert.deepEqual((await r.call('GET', '/api/books/upcoming', { token: reader })).body, { connected: false, items: [] });
    await r.call('PUT', '/api/settings', { token: admin, body: { chaptarr_url: fake.url, chaptarr_api_key: 'wrong' } });
    await r.app.chaptarr.sync();
    assert.match(r.app.chaptarr.last.error ?? '', /refused the API key/);
    const t = await r.call('POST', '/api/settings/chaptarr/test', { token: admin });
    assert.equal(t.status, 502);
    const up = (await r.call('GET', '/api/books/upcoming', { token: reader })).body;
    assert.deepEqual([up.connected, up.items], [true, []]);
    assert.equal(((await r.call('GET', '/api/books', { token: reader })).body as any[]).length, 6);
    assert.ok(admin);
  });
});
