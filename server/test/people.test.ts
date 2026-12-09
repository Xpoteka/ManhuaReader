import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { cleanRole, creditsOf, isArtistRole, isAuthorRole, isStudioName, nameKey, sortedNameKey, studioIn } from '../people.ts';
import { fakeMeta, type FakeMeta } from './fakemeta.ts';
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

type Brief = { id: number; name: string; kind: string; roles: string[]; author: boolean; artist: boolean; works: number; image: string | null };

describe('people helpers', () => {
  test('names written another way are the same person', () => {
    assert.equal(nameKey('Chu-Gong'), nameKey('Chugong'));
    assert.equal(nameKey('DUBU (Redice Studio)'), 'dubu');
    assert.equal(nameKey('Ádám'), 'adam');
    assert.equal(sortedNameKey('Jang Seong-Rak'), sortedNameKey('Seong-Rak Jang'));
    assert.notEqual(nameKey('Jang Seong-Rak'), nameKey('Seong-Rak Jang'));
  });

  test('studios: in brackets behind a name, or by the name itself (1.14.0)', () => {
    assert.equal(studioIn('DUBU (Redice Studio)'), 'Redice Studio');
    assert.equal(studioIn('Jang Sung-rak [REDICE Studio] '), 'REDICE Studio');
    assert.equal(studioIn('Chugong'), null);
    assert.equal(studioIn('(Studio only)'), null); // nobody in front of the brackets
    assert.ok(isStudioName('REDICE Studio') && isStudioName('Studio Khit') && isStudioName('Kakao Entertainment'));
    assert.ok(!isStudioName('Chugong') && !isStudioName('Art Studious'));
  });

  test('roles', () => {
    assert.equal(cleanRole('Art (chs 1-179)'), 'Art');
    assert.ok(isAuthorRole('Original Story'));
    assert.ok(isAuthorRole('Story & Art') && isArtistRole('Story & Art'));
    assert.ok(isArtistRole('Art'));
    assert.ok(!isAuthorRole('Translator (English)') && !isArtistRole('Lettering'));
    assert.ok(!isArtistRole('Art Assistant'));
  });

  test('credits: AniList staff, MangaUpdates authors and publishers, ComicInfo when nothing else', () => {
    const none = creditsOf(null, { writer: 'A, B', penciller: 'C' });
    assert.deepEqual(
      none.map((c) => `${c.name}:${c.role}`),
      ['A:Story', 'B:Story', 'C:Art'],
    );
  });
});

describe('people and companies', () => {
  test('one person across series and sites; their page, works in order, pictures; 18+ hidden', async () => {
    r = await readerServer({ metadataUrls: meta.urls });
    const { admin, reader } = await twoUsers(r);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    await r.app.metadata.run();

    // the series page names everyone once, with what they did there
    const tower = (await r.call('GET', '/api/series/3', { token: admin })).body;
    const credits = tower.credits as (Brief & { credited: string[] })[];
    const writer = credits.find((c) => c.name === 'Writer A')!;
    assert.deepEqual(writer.credited, ['Story']); // AniList's "Story" and MangaUpdates' "Writer-A" (Author) are one
    assert.ok(writer.author && !writer.artist);
    assert.equal(writer.works, 3); // Tower, Paged Saga and Night Garden (admin sees 18+)
    assert.match(writer.image!, /^\/api\/people\/\d+\/picture\?v=/);
    const artist = credits.find((c) => c.name === 'Artist B (Studio X)')!;
    assert.ok(artist.artist);
    const company = credits.find((c) => c.kind === 'company')!;
    assert.deepEqual([company.name, company.credited], ['Big Webtoon', ['Original publisher']]);
    assert.ok(credits.some((c) => c.name === 'Trans Lator' && !c.author && !c.artist));
    // MangaUpdates' "H-goon" is AniList's Hyeon-Gun (one of their other names there); "(chs 93-201)" is dropped
    assert.deepEqual(
      credits.filter((c) => /h(yeon)?-?g(u|oo)n/i.test(c.name)).map((c) => [c.name, c.credited]),
      [['Hyeon-Gun', ['Story']]],
    );

    // a reader who hides 18+ doesn't count Night Garden
    const forReader = (await r.call('GET', '/api/series/3', { token: reader })).body.credits.find((c: Brief) => c.name === 'Writer A');
    assert.equal(forReader.works, 2);

    // the list: search and filters
    const list = async (q: string, token = admin) => (await r!.call('GET', `/api/people?${q}`, { token })).body;
    assert.deepEqual(
      (await list('role=publisher')).people.map((p: Brief) => p.name),
      ['Big Webtoon'],
    );
    assert.deepEqual(
      (await list('role=author')).people.map((p: Brief) => p.name),
      ['Hyeon-Gun', 'Writer A'],
    );
    assert.deepEqual(
      (await list('role=staff')).people.map((p: Brief) => p.name),
      ['Trans Lator'],
    );
    assert.equal((await list('q=writer-a')).people[0].name, 'Writer A');
    assert.equal((await list('q=studio')).total, 0); // the studio in brackets is not part of the name
    assert.equal((await list('sort=works')).people[0].name, 'Writer A');
    assert.equal((await r.call('GET', '/api/people?role=nope', { token: admin })).status, 400);

    // the Library's Staff and Studios filters (1.14.0): cards say who is credited, by id, and the names come apart
    const cards = (await r.call('GET', '/api/library', { token: admin })).body as { id: number; title: string; people: number[] }[];
    const names = (await r.call('GET', '/api/library/people', { token: admin })).body as {
      staff: { name: string; ids: number[]; native?: string }[];
      studios: { name: string; ids: number[] }[];
    };
    const credited = (ids: number[]) => cards.filter((c) => c.people.some((id) => ids.includes(id))).map((c) => c.title);
    assert.deepEqual(
      cards
        .find((c) => c.id === 3)!
        .people.slice()
        .sort(),
      credits.map((c) => c.id).sort(),
    );
    const staffNames = names.staff.map((p) => p.name);
    assert.deepEqual(
      staffNames,
      [...staffNames].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
    ); // A to Z
    for (const n of ['Writer A', 'Artist B (Studio X)', 'Trans Lator', 'Hyeon-Gun']) assert.ok(staffNames.includes(n), n);
    assert.deepEqual(names.staff.find((p) => p.name === 'Writer A')!.ids, [writer.id]);
    assert.deepEqual(credited([writer.id]), ['Night Garden', 'Paged Saga', 'Tower of Tests']);
    // studios: the publisher, and the studio in brackets behind the artist, who counts for it
    assert.deepEqual(
      names.studios.map((p) => [p.name, p.ids]),
      [
        ['Big Webtoon', [company.id]],
        ['Studio X', [artist.id]],
      ],
    );
    assert.deepEqual(credited(names.studios[1].ids), ['Tower of Tests']);
    // a reader who hides 18+ gets nobody who is only credited there, and no 18+ cards
    const theirCards = (await r.call('GET', '/api/library', { token: reader })).body as { title: string; people: number[] }[];
    assert.ok(!theirCards.some((c) => c.title === 'Night Garden'));
    const theirNames = (await r.call('GET', '/api/library/people', { token: reader })).body as typeof names;
    assert.ok(theirNames.staff.some((p) => p.name === 'Writer A'));
    assert.equal((await r.call('GET', '/api/library/people', {})).status, 401);

    // the page of a person: details from AniList, works in time order, with what is on this server
    const page = (await r.call('GET', `/api/people/${writer.id}`, { token: admin })).body;
    assert.equal(page.details, 'ready');
    assert.equal(page.description, 'Writes towers.');
    assert.equal(page.born, '1985-03-04');
    assert.equal(page.hometown, 'Seoul');
    assert.deepEqual(page.links[0], { site: 'AniList', url: 'https://anilist.co/staff/501' });
    const titles = page.works.map((w: { title: string }) => w.title);
    for (const t of ['Tower of Tests', 'Paged Saga', 'Night Garden', 'First Steps', 'Naughty']) assert.ok(titles.includes(t), t);
    assert.equal(titles.filter((t: string) => t === 'Tower of Tests').length, 1); // the AniList entry is the series here
    const at = (t: string) => titles.indexOf(t);
    assert.ok(at('First Steps') < at('Naughty') && at('Naughty') < at('Paged Saga') && at('Paged Saga') < at('Tower of Tests')); // 2012, 2015, 2020-05, 2024-01
    const first = page.works.find((w: { title: string }) => w.title === 'First Steps');
    assert.equal(first.series_id, null);
    assert.equal(first.date, '2012-07');
    assert.match(first.image, /\/api\/people\/\d+\/art\/work-1\?v=/);
    const onServer = page.works.find((w: { title: string }) => w.title === 'Paged Saga');
    assert.equal(onServer.series_id, 2);
    assert.deepEqual(onServer.roles, ['Story & Art']);
    assert.equal(onServer.chapters, 2);

    // pictures
    const pic = await r.call('GET', writer.image!, { token: admin });
    assert.equal(pic.status, 200);
    assert.equal((await r.call('GET', first.image, { token: admin })).status, 200);

    // a reader who hides 18+ sees neither Night Garden nor the 18+ work online
    const theirs = (await r.call('GET', `/api/people/${writer.id}`, { token: reader })).body;
    const theirTitles = theirs.works.map((w: { title: string }) => w.title);
    assert.ok(!theirTitles.includes('Night Garden') && !theirTitles.includes('Naughty'));

    // MangaUpdates only: picture and works from there
    const b = (await r.call('GET', `/api/people/${artist.id}`, { token: admin })).body;
    assert.equal(b.hometown, 'Busan');
    assert.match(b.image, /picture/);
    assert.ok(b.works.some((w: { title: string; date: string }) => w.title === 'Old Sketches' && w.date === '2010'));
    assert.equal(b.works.filter((w: { title: string }) => w.title === 'Tower of Tests').length, 1);

    // a company: what MangaUpdates says, the series here and how many there are in all
    const c = (await r.call('GET', `/api/people/${company.id}`, { token: admin })).body;
    assert.equal(c.company_type, 'Korean');
    assert.equal(c.works_total, 3196);
    assert.deepEqual(
      c.works.map((w: { series_id: number }) => w.series_id),
      [3],
    );

    // details are fetched once
    const before = meta.calls.length;
    await r.call('GET', `/api/people/${writer.id}`, { token: admin });
    assert.equal(meta.calls.length, before);
    assert.equal((await r.call('GET', '/api/people/999999', { token: admin })).status, 404);
  });

  test('search finds series by other titles, people and tags; tags are on library cards', async () => {
    r = await readerServer({ metadataUrls: meta.urls });
    const { admin, reader } = await twoUsers(r);
    await r.app.metadata.run();
    const card = (await r.call('GET', '/api/library', { token: admin })).body.find((s: { id: number }) => s.id === 3);
    assert.ok(card.tags.includes('Dungeon'));
    assert.ok(!(await r.call('GET', '/api/library', { token: reader })).body.find((s: { id: number }) => s.id === 3).tags.includes('Nudity'));
    const search = async (q: string) => (await r!.call('GET', `/api/search?q=${encodeURIComponent(q)}`, { token: admin })).body;
    const byPerson = await search('writer a');
    assert.deepEqual(byPerson.series.map((x: { id: number }) => x.id).sort(), [2, 3]); // Night Garden hidden for this admin
    assert.equal(byPerson.series[0].field, 'person');
    assert.equal(byPerson.people[0].name, 'Writer A');
    const byTag = await search('dungeon');
    assert.deepEqual(byTag.tags[0], { name: 'Dungeon', count: 2 });
    assert.ok(byTag.series.some((x: { id: number; field: string }) => x.id === 3 && x.field === 'tag'));
    const byAlt = await search('shiken');
    assert.deepEqual(byAlt.series, [{ id: 3, field: 'title', text: 'Shiken no Tou' }]);
    assert.deepEqual((await search('x')).series, []);
  });

  test('big answers are gzipped for clients that ask', async () => {
    r = await readerServer({ metadataUrls: meta.urls });
    const { admin } = await twoUsers(r);
    await r.app.metadata.run();
    const res = await fetch(`${r.url}/api/series/3`, { headers: { Authorization: `Bearer ${admin}`, 'Accept-Encoding': 'gzip' } });
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    assert.equal((await res.json()).title, 'Tower of Tests');
  });
});
