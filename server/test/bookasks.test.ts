/** 1.8.0: asking for books and audiobooks, sent to Chaptarr the way its API needs (see chaptarr.ts). */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, describe, test } from 'node:test';

import { makeBookLibrary } from './bookfixtures.ts';
import { authorBooks, englishOriginals, isBundle } from '../chaptarr.ts';
import { RETRY_MS, SETTLE_MS } from '../booksearches.ts';
import { CHAPTARR_KEY, type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader | null = null;
afterEach(async () => {
  await r?.close();
  r = null;
});

type Row = { id: number; authorId: number; title: string; mediaType: string; foreignBookId: string; foreignEditionId: string; monitored: boolean; work?: string; language?: string; hasFiles?: boolean; ratings?: { votes: number }; isOmnibus?: boolean; seriesTitle?: string; releaseDate?: string; editions?: Edition[] };
type Edition = { id: number; language: string; monitored: boolean; releaseDate?: string; format?: string; ratings?: { votes: number } };
type Fake = {
  history: { bookId: number; eventType: string; date: string }[];
  queue: number[];
  url: string;
  calls: { method: string; path: string; body: any }[];
  authors: any[];
  rows: Row[];
  profiles: { id: number; name: string; profileType: number; allowedLanguages?: string }[];
  close: () => Promise<void>;
};

/** A Chaptarr that behaves like the real one: authors with catalogues, rows per format, placeholders. */
async function fakeChaptarr(): Promise<Fake> {
  const fake: Fake = {
    url: '',
    calls: [],
    authors: [{ id: 1, authorName: 'Pat Doc', foreignAuthorId: 'gr:1', ebookMonitorFuture: true, audiobookMonitorFuture: false }],
    rows: [],
    profiles: [
      { id: 8, name: 'Ebook Default', profileType: 2 },
      { id: 9, name: 'Audiobook Default', profileType: 1 },
    ],
    history: [],
    queue: [],
    close: async () => {},
  };
  let nextRow = 100;
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const method = req.method ?? 'GET';
    fake.calls.push({ method, path: url.pathname + url.search, body });
    const json = (d: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(d));
    };
    if (req.headers['x-api-key'] !== CHAPTARR_KEY) return json({}, 401);
    const p = url.pathname;
    if (p === '/api/v1/book/lookup')
      return json([
        {
          id: 0,
          title: 'Crocodile',
          foreignBookId: 'hc:900',
          releaseDate: '2027-03-01T00:00:00Z',
          overview: '<p>Book <b>nine</b>.</p>',
          remoteCover: 'https://covers.example/croc.jpg',
          author: { id: 0, authorName: 'Matt Dinniman', foreignAuthorId: 'hc:55' },
        },
        { id: 0, title: 'Crocodile: Study Guide', foreignBookId: 'hc:901', author: { authorName: 'Someone' } },
        {
          id: 0,
          title: 'Second Manual',
          foreignBookId: 'gr:77',
          images: [{ url: '/MediaCoverProxy/x.jpg' }],
          author: { authorName: 'Pat Doc', foreignAuthorId: 'gr:1' },
        },
        { id: 0, title: 'Croc / Manual', foreignBookId: 'gr:78', author: { authorName: 'Pat Doc', foreignAuthorId: 'gr:1' } },
        { id: 0, title: 'The Manual', foreignBookId: 'gr:7', author: { authorName: 'Pat Doc', foreignAuthorId: 'gr:1' } },
      ]);
    if (p === '/api/v1/author' && method === 'GET') return json(fake.authors);
    const a = /^\/api\/v1\/author\/(\d+)$/.exec(p);
    if (a && method === 'GET') return json(fake.authors.find((x) => x.id === Number(a[1])));
    if (a && method === 'PUT') {
      const i = fake.authors.findIndex((x) => x.id === Number(a[1]));
      fake.authors[i] = body;
      return json(body, 202);
    }
    if (p === '/api/v1/rootfolder')
      return json([
        { id: 1, path: '/books' },
        { id: 2, path: '/audiobooks' },
      ]);
    if (p === '/api/v1/qualityprofile')
      return json([
        { id: 5, name: 'Audio', profileType: 'audiobook' },
        { id: 4, name: 'E-Book', profileType: 'ebook' },
      ]);
    if (p === '/api/v1/metadataprofile' && method === 'POST') {
      fake.profiles.push({ id: 20 + fake.profiles.length, ...body });
      return json(fake.profiles.at(-1), 201);
    }
    if (p === '/api/v1/metadataprofile') return json(fake.profiles);
    if (p === '/api/v1/author/editor' && method === 'PUT') {
      const { authorIds, ...set } = body;
      for (const x of fake.authors) if (authorIds.includes(x.id)) Object.assign(x, set);
      return json([], 202);
    }
    if (p === '/api/v1/book' && method === 'POST') {
      // a new author, its catalogue unmonitored: rows per format, a placeholder and a resolved edition
      const id = 2;
      fake.authors.push({ id, ...body.author });
      for (const mediaType of ['ebook', 'audiobook']) {
        fake.rows.push({
          id: nextRow++,
          authorId: id,
          title: 'Crocodile',
          mediaType,
          foreignBookId: 'hc:900',
          foreignEditionId: 'default-1',
          monitored: false,
        });
        fake.rows.push({ id: nextRow++, authorId: id, title: 'Crocodile', mediaType, foreignBookId: 'hc:900', foreignEditionId: 'hc:e1', monitored: false });
        fake.rows.push({
          id: nextRow++,
          authorId: id,
          title: 'Crocodile: A Novel of Dungeon Crawling Excellence',
          mediaType,
          foreignBookId: 'hc:900',
          foreignEditionId: 'hc:e2',
          monitored: false,
        });
      }
      return json({ id: 100, authorId: id });
    }
    if (p === '/api/v1/book' && method === 'GET') return json(fake.rows.filter((x) => x.authorId === Number(url.searchParams.get('authorId'))));
    if (p === '/api/v1/queue') return json({ records: fake.queue.map((bookId) => ({ id: bookId, bookId })) });
    if (p === '/api/v1/history') return json({ records: fake.history.filter((h) => h.bookId === Number(url.searchParams.get('bookId'))) });
    if (p === '/api/v1/edition')
      return json(url.searchParams.getAll('bookId').flatMap((id) => fake.rows.filter((x) => x.id === Number(id)).flatMap((x) => (x.editions ?? [{ language: x.language, monitored: true }]).map((e) => ({ ...e, bookId: x.id })))));
    const sib = /^\/api\/v1\/book\/(\d+)\/siblings$/.exec(p);
    if (sib) {
      const me = fake.rows.find((x) => x.id === Number(sib[1]))!;
      return json({ siblings: fake.rows.filter((x) => x !== me && me.work && x.work === me.work).map((x) => ({ bookId: x.id, mediaType: x.mediaType, title: x.title })) });
    }
    const one = /^\/api\/v1\/book\/(\d+)$/.exec(p);
    if (one && method === 'PUT') {
      fake.rows.find((x) => x.id === Number(one[1]))!.editions = body.editions;
      return json(body, 202);
    }
    if (one && method === 'GET') return json(fake.rows.find((x) => x.id === Number(one[1])));
    if (p === '/api/v1/book/monitor' && method === 'PUT') {
      for (const row of fake.rows) if (body.bookIds.includes(row.id)) row.monitored = body.monitored;
      return json({}, 202);
    }
    if (p === '/api/v1/command' && method === 'POST') return json({ id: 1, name: body.name }, 201);
    json({ message: 'not here' }, 404);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () =>
    new Promise<void>((ok) => {
      server.close(() => ok());
      server.closeAllConnections();
    });
  return fake;
}

describe('asking for books (Chaptarr)', () => {
  let fake: Fake;
  after(async () => {
    await fake?.close();
  });

  test('search leaves out study guides and Chaptarr-only covers, and says what is here already', async () => {
    fake = await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    const { reader } = await twoUsers(r);
    const found = (await r.call('GET', '/api/discover/books?q=croc&kind=ebook', { token: reader })).body as any[];
    assert.deepEqual(
      found.map((f) => [f.title, f.author, f.year, f.cover, f.indexer]),
      [
        ['Crocodile', 'Matt Dinniman', '2027', 'https://covers.example/croc.jpg', 'chaptarr-ebook'],
        ['Second Manual', 'Pat Doc', null, null, 'chaptarr-ebook'],
        ['The Manual', 'Pat Doc', null, null, 'chaptarr-ebook'],
        ['Croc / Manual', 'Pat Doc', null, null, 'chaptarr-ebook'], // several books in one: last
      ],
    );
    assert.equal(found[0].overview, 'Book nine .');
    // The Manual (a PDF by Pat Doc) is in the books folder already
    assert.ok(found[2].book_id);
    assert.equal(found[0].book_id, null);
    assert.equal((await r.call('GET', '/api/requests', { token: reader })).body.books, true);
  });

  test('a reader asks, an admin says yes: the author is added with this format only, the best row monitored and searched', async () => {
    fake ??= await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    r.app.chaptarr.pollMs = 0;
    const { admin, reader } = await twoUsers(r);
    const asked = await r.call('POST', '/api/requests', {
      token: reader,
      body: { indexer: 'chaptarr-audiobook', indexer_id: 'hc:900', title: 'Crocodile', author: 'Matt Dinniman', foreign_author_id: 'hc:55' },
    });
    assert.equal(asked.status, 201);
    assert.deepEqual([asked.body.status, asked.body.kind, asked.body.type, asked.body.author], ['pending', 'audiobook', 'Audiobook', 'Matt Dinniman']);
    assert.equal(fake.calls.filter((c) => c.method !== 'GET').length, 0); // nothing sent before the yes
    // asked twice: no
    const again = await r.call('POST', '/api/requests', { token: reader, body: { indexer: 'chaptarr-audiobook', indexer_id: 'hc:900', title: 'Crocodile' } });
    assert.equal(again.status, 409);

    const yes = await r.call('PUT', `/api/requests/${asked.body.id}`, { token: admin, body: { status: 'approved' } });
    assert.equal(yes.status, 200, JSON.stringify(yes.body));
    assert.equal(yes.body.status, 'approved');
    const post = fake.calls.find((c) => c.method === 'POST' && c.path === '/api/v1/book')!;
    assert.equal(post.body.monitored, false);
    assert.equal(post.body.rootFolderPath, '/audiobooks');
    assert.deepEqual(
      [post.body.ebookQualityProfileId, post.body.audiobookQualityProfileId, post.body.ebookMetadataProfileId, post.body.audiobookMetadataProfileId],
      [4, 5, 8, 9],
    );
    assert.deepEqual([post.body.author.ebookMonitorFuture, post.body.author.audiobookMonitorFuture], [false, true]);
    assert.deepEqual([post.body.author.ebookRootFolderPath, post.body.author.audiobookRootFolderPath], ['/books', '/audiobooks']);
    // the resolved audiobook row with the plain title, not the placeholder or the long title
    const monitored = fake.rows.filter((x) => x.monitored);
    assert.deepEqual(
      monitored.map((x) => [x.mediaType, x.foreignEditionId, x.title]),
      [['audiobook', 'hc:e1', 'Crocodile']],
    );
    const search = fake.calls.find((c) => c.method === 'POST' && c.path === '/api/v1/command')!;
    assert.deepEqual(search.body, { name: 'BookSearch', bookIds: [monitored[0].id] });
  });

  test("an admin's own ask goes straight to Chaptarr; a known author gets the format turned on first", async () => {
    await fake?.close();
    fake = await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    r.app.chaptarr.pollMs = 0;
    const { admin } = await twoUsers(r);
    fake.rows.push({ id: 7, authorId: 1, title: 'Second Manual', mediaType: 'audiobook', foreignBookId: 'gr:77', foreignEditionId: 'gr:e7', monitored: false });
    const added = await r.call('POST', '/api/requests', {
      token: admin,
      body: { indexer: 'chaptarr-audiobook', indexer_id: 'gr:77', title: 'Second Manual', author: 'Pat Doc', foreign_author_id: 'gr:1' },
    });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.status, 'approved');
    assert.ok(!fake.calls.some((c) => c.method === 'POST' && c.path === '/api/v1/book')); // the author was there
    const put = fake.calls.find((c) => c.method === 'PUT' && c.path === '/api/v1/author/1')!;
    assert.equal(put.body.audiobookMonitorFuture, true);
    assert.equal(fake.rows.find((x) => x.id === 7)!.monitored, true);
  });

  test('a reader who downloads without asking: added at once, by the server default or their own switch', async () => {
    await fake?.close();
    fake = await fakeChaptarr();
    r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
    r.app.chaptarr.pollMs = 0;
    const { admin, reader, readerId } = await twoUsers(r);
    const alice = async () => {
      const u = ((await r!.call('GET', '/api/users', { token: admin })).body as any[]).find((x) => x.id === readerId);
      return [u.can_download, u.can_download_choice];
    };
    const direct = async () => (await r!.call('GET', '/api/requests', { token: reader })).body.direct;
    const ask = (kind: string) =>
      r!.call('POST', '/api/requests', {
        token: reader,
        body: { indexer: `chaptarr-${kind}`, indexer_id: 'hc:900', title: 'Crocodile', author: 'Matt Dinniman', foreign_author_id: 'hc:55' },
      });
    // off until an admin says otherwise
    assert.deepEqual([await direct(), await alice()], [false, [false, null]]);

    // the server's default covers everyone without a choice of their own
    const set = await r.call('PUT', '/api/settings', { token: admin, body: { can_download_default: true } });
    assert.equal(set.body.can_download_default, true);
    assert.deepEqual([await direct(), await alice()], [true, [true, null]]);
    const added = await ask('audiobook');
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.status, 'approved');
    assert.ok(fake.calls.some((c) => c.path === '/api/v1/command' && c.body.name === 'BookSearch'));

    // their own switch wins over the default
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { can_download: false } });
    assert.deepEqual([await direct(), await alice()], [false, [false, false]]);
    assert.equal((await ask('ebook')).body.status, 'pending');
    await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { can_download: null } });
    assert.deepEqual(await alice(), [true, null]);

    // only admins change it, and it is yes or no
    assert.equal((await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { can_download: 'yes' } })).status, 400);
    assert.equal((await r.call('PUT', '/api/settings', { token: reader, body: { can_download_default: true } })).status, 403);
    // and they still can't decide about anyone's asks
    assert.equal((await r.call('PUT', `/api/requests/${added.body.id}`, { token: reader, body: { status: 'denied' } })).status, 403);
    // 18+ stays its own permission
    const adult = await r.call('POST', '/api/requests', { token: reader, body: { indexer: 'chaptarr-ebook', indexer_id: 'hc:9', title: 'X', adult: true } });
    assert.equal(adult.status, 403);
    // a new account can be made with it off
    const bob = await r.call('POST', '/api/users', { token: admin, body: { username: 'bob', password: 'bob-password', can_download: false } });
    assert.deepEqual([bob.body.can_download, bob.body.can_download_choice], [false, false]);
  });

  describe('nothing found (1.39.0)', () => {
    const MIN = 60_000;
    const row = (id: number, title: string, more: Partial<Row> = {}): Row => ({
      id, authorId: 1, title, mediaType: 'ebook', foreignBookId: `gr:${id}`, foreignEditionId: `gr:e${id}`, monitored: false, work: 'w', language: 'German', ...more,
    });
    async function asked() {
      await fake?.close();
      fake = await fakeChaptarr();
      r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
      r.app.chaptarr.pollMs = 0;
      fake.rows.push(
        row(7, 'Momo: Ein Märchen-Roman'),
        row(8, 'Momo'),
        row(9, 'Momo', { mediaType: 'audiobook' }),
        row(10, 'Momo', { language: 'English' }),
        row(11, 'Momo', { language: undefined }),
        row(12, 'Momo / Die unendliche Geschichte'),
        row(13, 'Jim Knopf', { work: 'other' }),
      );
      const { admin } = await twoUsers(r);
      const res = await r.call('POST', '/api/requests', {
        token: admin,
        body: { indexer: 'chaptarr-ebook', indexer_id: 'gr:7', title: 'Momo: Ein Märchen-Roman', author: 'Pat Doc', foreign_author_id: 'gr:1' },
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      fake.calls.length = 0;
      const state = async () => (await r!.call('GET', '/api/requests', { token: admin })).body.requests[0];
      const searched = () => fake.calls.filter((c) => c.path === '/api/v1/command').map((c) => c.body.bookIds[0]);
      return { state, searched, start: Date.now() };
    }

    test('another edition of the same book, format and language is searched instead; then daily', async () => {
      const { state, searched, start } = await asked();
      const check = (ms: number) => r!.app.searches.check(start + ms);
      await check(MIN); // Chaptarr may still be looking
      assert.deepEqual([searched(), (await state()).missing], [[], false]);
      await check(SETTLE_MS + MIN);
      assert.deepEqual([searched(), (await state()).missing, (await state()).status], [[8], true, 'approved']);
      // only one of them stays monitored, or both would download
      assert.deepEqual(fake.rows.filter((x) => x.monitored).map((x) => x.id), [8]);
      // no other edition fits: not the audiobook, another or unknown language, the bundle, another book
      await check(2 * SETTLE_MS + 2 * MIN);
      await check(4 * 60 * MIN);
      assert.deepEqual(searched(), [8]);
      // a day later from the start again
      await check(RETRY_MS + 2 * 60 * MIN);
      assert.deepEqual(searched(), [8, 7]);
      assert.deepEqual(fake.rows.filter((x) => x.monitored).map((x) => x.id), [7]);
    });

    test('a download under way, in the queue or done is left alone, and says so again', async () => {
      const { state, searched, start } = await asked();
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      assert.equal((await state()).missing, true);
      fake.history.push({ bookId: 8, eventType: 'grabbed', date: new Date(start).toISOString() });
      await r!.app.searches.check(start + 2 * SETTLE_MS + 2 * MIN);
      assert.deepEqual([(await state()).missing, searched()], [false, [8]]);
      // it failed: once Chaptarr had its own try, it is missing again
      const failed = start + 3 * 60 * MIN;
      fake.history.unshift({ bookId: 8, eventType: 'downloadFailed', date: new Date(failed).toISOString() });
      await r!.app.searches.check(failed + MIN);
      assert.equal((await state()).missing, false);
      fake.queue.push(8);
      await r!.app.searches.check(failed + SETTLE_MS + MIN);
      assert.equal((await state()).missing, false);
      fake.queue.length = 0;
      await r!.app.searches.check(failed + 90 * MIN);
      assert.equal((await state()).missing, true);
      // the history was cleaned up, the file is there
      fake.history.length = 0;
      fake.rows.find((x) => x.id === 8)!.hasFiles = true;
      await r!.app.searches.check(failed + 3 * 60 * MIN);
      assert.deepEqual([(await state()).missing, searched()], [false, [8]]);
    });

    test('Chaptarr away: nothing changes', async () => {
      const { state, start } = await asked();
      await fake.close();
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      assert.deepEqual([(await state()).missing, (await state()).status], [false, 'approved']);
      fake = await fakeChaptarr();
    });

    test('titles that are several books in one', () => {
      for (const x of ['Die Unendliche Geschichte / Momo', 'Dune Box Set', 'The Shivered Sky: The Complete Series Omnibus', 'Carl Series 8-Book Collection Set', 'The Shivered Sky: Books 1-3', "The End: Publisher's Pack 2", 'Set Vol 1-6', 'Jim Knopf. Sammelband'])
        assert.ok(isBundle(x), x);
      for (const x of ['Momo', '9/11', 'Catch-22', 'Fahrenheit 451', 'Carl (Dungeon Crawler Carl 5) (German Edition)', 'The Book Thief', 'Horizon: The Beginning, Book 4', 'Die unendliche Geschichte: Band 1'])
        assert.ok(!isBundle(x), x);
    });
  });

  describe('the language of books (1.41.0)', () => {
    const ed = (id: number, language: string, year: number, more: Partial<Edition> = {}): Edition => ({ id, language, monitored: false, releaseDate: `${year}-01-01T00:00:00Z`, format: 'ebook', ratings: { votes: 1 }, ...more });
    const row = (id: number, title: string, editions: Edition[]): Row => ({ id, authorId: 1, title, mediaType: 'ebook', foreignBookId: `gr:${id}`, foreignEditionId: `gr:e${id}`, monitored: false, editions });
    /** Chaptarr picked the newest edition, a German one. */
    const english = () => [
      row(7, 'Der Anfang', [ed(70, 'deu', 2026, { monitored: true }), ed(71, 'eng', 2016, { format: 'audiobook', ratings: { votes: 90 } }), ed(72, 'eng', 2017, { ratings: { votes: 50 } }), ed(73, 'eng', 2018)]),
      row(8, 'Second', [ed(80, 'eng', 2018, { monitored: true })]),
      row(9, 'Nur deutsch', [ed(90, 'deu', 2020, { monitored: true })]),
    ];
    const german = () => [row(7, 'Momo', [ed(70, 'eng', 1985, { monitored: true }), ed(71, 'deu', 1973)]), row(8, 'Jim Knopf', [ed(80, 'deu', 1960, { monitored: true })])];
    async function asked(rows: Row[], language: string, author: object = {}, profiles: Fake['profiles'] = []) {
      await fake?.close();
      fake = await fakeChaptarr();
      Object.assign(fake.authors[0], { ebookMetadataProfileId: 8, audiobookMetadataProfileId: 9 }, author);
      fake.rows.push(...rows);
      fake.profiles.push(...profiles);
      r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
      r.app.chaptarr.pollMs = 0;
      const { admin } = await twoUsers(r);
      if (language) assert.equal((await r.call('PUT', '/api/settings', { token: admin, body: { book_language: language } })).body.book_language, language);
      const ask = async (id: number) => {
        const res = await r!.call('POST', '/api/requests', { token: admin, body: { indexer: 'chaptarr-ebook', indexer_id: `gr:${id}`, title: fake.rows.find((x) => x.id === id)!.title, author: 'Pat Doc', foreign_author_id: 'gr:1' } });
        assert.equal(res.status, 201, JSON.stringify(res.body));
      };
      await ask(7);
      return { admin, ask };
    }
    const picked = (id: number) => fake.rows.find((x) => x.id === id)!.editions!.filter((e) => e.monitored).map((e) => e.id);
    const allows = () => [fake.authors[0].ebookMetadataProfileId, fake.authors[0].audiobookMetadataProfileId].map((id) => fake.profiles.find((p) => p.id === id)?.allowedLanguages);
    const commands = () => fake.calls.filter((c) => c.path === '/api/v1/command').map((c) => c.body.name);

    test('off at first: Chaptarr picks', async () => {
      const { admin } = await asked(english(), '');
      assert.deepEqual([picked(7), allows(), commands()], [[70], [undefined, undefined], ['BookSearch']]);
      assert.equal((await r!.call('GET', '/api/settings', { token: admin })).body.book_language, '');
      assert.equal((await r!.call('PUT', '/api/settings', { token: admin, body: { book_language: 'xx' } })).status, 400);
    });

    test('an author who writes in English: English editions and releases only, set once', async () => {
      const { ask } = await asked(english(), 'de');
      // the same format first, then the best known
      assert.deepEqual([picked(7), allows()], [[72], ['English', 'English']]);
      assert.deepEqual(commands(), ['BookSearch', 'RefreshAuthor']);
      const profiles = fake.profiles.length;
      await ask(8);
      assert.deepEqual([commands(), fake.profiles.length], [['BookSearch', 'RefreshAuthor', 'BookSearch'], profiles]);
    });

    test('any other author: the language chosen', async () => {
      await asked(german(), 'de');
      assert.deepEqual([picked(7), allows()], [[71], ['German', 'German']]);
    });

    test('a language an admin chose for the author in Chaptarr stays', async () => {
      await asked(english(), 'de', { ebookMetadataProfileId: 30 }, [{ id: 30, name: 'Deutsch', profileType: 2, allowedLanguages: 'German' }]);
      assert.deepEqual([picked(7), allows(), commands()], [[70], ['German', undefined], ['BookSearch']]);
    });

    test('the oldest edition tells the original', () => {
      const of = (rows: Row[]) => englishOriginals(rows.flatMap((x) => x.editions!.map((e) => ({ ...e, bookId: x.id }))));
      assert.equal(of(english()), true);
      assert.equal(of(german()), false);
      assert.equal(englishOriginals([{ bookId: 1, language: 'eng' }]), null);
    });
  });

  describe("the author's other books (1.40.0)", () => {
    const MIN = 60_000;
    const DAY = 24 * 60 * MIN;
    const row = (id: number, title: string, votes: number, more: Partial<Row> = {}): Row => ({
      id, authorId: 1, title, mediaType: 'ebook', foreignBookId: `gr:${id}`, foreignEditionId: `gr:e${id}`, monitored: false, language: 'German', ratings: { votes }, ...more,
    });
    const audio = { mediaType: 'audiobook' };
    async function asked(on: boolean) {
      await fake?.close();
      fake = await fakeChaptarr();
      r = await readerServer({ lib: null, books: makeBookLibrary(), chaptarrUrl: fake.url });
      r.app.chaptarr.pollMs = 0;
      fake.rows.push(row(7, 'Momo', 900), row(8, 'Momo', 800, audio), row(9, 'Lenchen', 20), row(10, 'Momo', 5000, { language: 'English' }));
      const { admin, reader } = await twoUsers(r);
      assert.equal((await r.call('GET', '/api/settings', { token: admin })).body.whole_author, false);
      if (on) assert.equal((await r.call('PUT', '/api/settings', { token: admin, body: { whole_author: true } })).body.whole_author, true);
      const res = await r.call('POST', '/api/requests', { token: admin, body: { indexer: 'chaptarr-ebook', indexer_id: 'gr:7', title: 'Momo', author: 'Pat Doc', foreign_author_id: 'gr:1' } });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      // the asked one is on its way: only the others are searched below
      fake.history.push({ bookId: 7, eventType: 'grabbed', date: new Date().toISOString() });
      fake.calls.length = 0;
      const searched = () => fake.calls.filter((c) => c.path === '/api/v1/command').map((c) => c.body.bookIds[0]);
      const waiting = async () => (await r!.call('GET', '/api/settings', { token: admin })).body.whole_author_waiting;
      return { admin, reader, id: res.body.id as number, searched, waiting, start: Date.now() };
    }

    test('off at first: only the book asked for', async () => {
      const { searched, start, waiting } = await asked(false);
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      assert.deepEqual([searched(), await waiting()], [[], 0]);
    });

    test('on: both formats in the same language, the best known first, one per look and only once', async () => {
      const { searched, start, waiting } = await asked(true);
      await r!.app.searches.check(start + MIN); // the catalogue may still be coming
      assert.deepEqual(searched(), []);
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      assert.deepEqual([searched(), await waiting()], [[8], 1]);
      assert.equal(fake.authors[0].audiobookMonitorFuture, true);
      await r!.app.searches.check(start + 2 * SETTLE_MS + MIN);
      await r!.app.searches.check(start + 3 * SETTLE_MS + MIN);
      assert.deepEqual([searched(), await waiting()], [[8, 9], 0]);
      // they stay monitored: Chaptarr takes a release that comes later
      assert.deepEqual(fake.rows.filter((x) => x.monitored).map((x) => x.id), [7, 8, 9]);
      // a day later the catalogue is read once more, then never again
      fake.rows.push(row(11, 'Jim Knopf', 300));
      await r!.app.searches.check(start + DAY + 2 * SETTLE_MS);
      fake.rows.push(row(12, 'Wunschpunsch', 300));
      await r!.app.searches.check(start + 3 * DAY);
      assert.deepEqual(searched(), [8, 9, 11]);
    });

    test('turning it off or taking the ask back stops the rest; readers can not change it', async () => {
      const { admin, reader, id, searched, start, waiting } = await asked(true);
      assert.equal((await r!.call('PUT', '/api/settings', { token: reader, body: { whole_author: false } })).status, 403);
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      await r!.call('PUT', '/api/settings', { token: admin, body: { whole_author: false } });
      await r!.app.searches.check(start + 2 * SETTLE_MS + MIN);
      assert.deepEqual([searched(), await waiting()], [[8], 1]);
      await r!.call('PUT', '/api/settings', { token: admin, body: { whole_author: true } });
      assert.equal((await r!.call('DELETE', `/api/requests/${id}`, { token: admin })).status, 200);
      await r!.app.searches.check(start + 3 * SETTLE_MS + MIN);
      assert.deepEqual([searched(), await waiting()], [[8], 0]);
    });

    test('Chaptarr away: everything waits for it', async () => {
      const { start, waiting } = await asked(true);
      await r!.app.searches.check(start + SETTLE_MS + MIN);
      await fake.close();
      for (let i = 2; i < 8; i++) await r!.app.searches.check(start + i * SETTLE_MS + MIN);
      assert.equal(await waiting(), 1);
      fake = await fakeChaptarr();
    });

    test('one row per book: no box sets, comics, radio plays, unpublished or unknown ones', () => {
      const pick = (rows: Row[]) => authorBooks(rows, (id) => rows.find((x) => x.id === id)!.language ?? '', 'german', Date.parse('2026-12-01')).map((b) => b.id);
      assert.deepEqual(
        pick([
          row(1, 'Momo', 100),
          row(2, 'Momo', 3000),
          row(3, 'Momo: Ein Bilderbuch', 40),
          row(18, 'Momo. Die Komplettlesung', 40),
          row(4, 'Momo / Jim Knopf', 40),
          row(5, 'Momo - Das Hörspiel', 250, audio),
          row(6, 'Alles', 60, { isOmnibus: true }),
          row(7, 'Carl', 60, { seriesTitle: 'Carl Graphic Novel #1' }),
          row(8, 'Bald', 60, { releaseDate: '2027-03-01T00:00:00Z' }),
          row(9, 'Das Mathebuch', 0),
          row(10, 'Star Wars: Thrawn', 70),
          row(11, 'Star Wars: Ahsoka', 65),
          row(12, 'Platzhalter', 60, { foreignEditionId: 'default-1' }),
          // here, or looked for, in another edition
          row(13, 'Lenchens Geheimnis', 60),
          row(14, 'Lenchens Geheimnis (German Edition)', 10, { hasFiles: true }),
          row(15, 'Der Wunschpunsch', 60),
          row(16, 'Der Wunschpunsch', 10, { monitored: true }),
          row(17, 'Der Wunschpunsch', 50, audio),
        ]),
        [2, 10, 11, 17],
      );
      // an author hardly anyone knows: no votes needed
      assert.deepEqual(pick([row(1, 'Erstling', 2), row(2, 'Zweitling', 0)]), [1, 2]);
    });
  });

  test('without Chaptarr, book asks are refused and series asks still need ManhuaScraper', async () => {
    r = await readerServer({ lib: null, books: makeBookLibrary() });
    const { reader } = await twoUsers(r);
    assert.equal((await r.call('GET', '/api/discover/books?q=croc', { token: reader })).status, 503);
    const ask = await r.call('POST', '/api/requests', { token: reader, body: { indexer: 'chaptarr-ebook', indexer_id: 'hc:900', title: 'Crocodile' } });
    assert.equal(ask.status, 503);
    assert.equal((await r.call('GET', '/api/requests', { token: reader })).body.books, false);
  });
});
