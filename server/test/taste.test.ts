/** 1.44.0: Your taste, what Discover goes by for a reader, said back to them (foryou.ts, /api/taste). */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { type Item, MOODS, readerTaste, type TasteInput, type Touch, type Trait } from '../foryou.ts';
import { cbz, makeLibrary } from './fixtures.ts';
import { readerServer, twoUsers } from './helpers.ts';

const g = (label: string): Trait => ({ key: `g:${label.toLowerCase()}`, label, w: 1, kind: 'genre' });
const person = (id: number, label: string): Trait => ({ key: `p:${id}`, label, w: 1.5, kind: 'person' });
const series = (id: number, title: string, traits: Trait[]): Item => ({
  domain: 'series',
  id,
  title,
  traits,
  year: 2020,
  added_at: '2026-01-01T00:00:00Z',
  popularity: null,
});
const read = (id: number, chapters: number, lastAt: string | null, more: Partial<Touch> = {}): Touch => ({
  domain: 'series',
  id,
  read: chapters,
  last_at: lastAt,
  finished: false,
  rating: null,
  saved: false,
  dropped: false,
  opens: 0,
  ...more,
});
const SAFE = MOODS.filter((m) => !m.adult);
const ITEMS = [
  series(1, 'Sword Saint', [g('Action'), g('Murim'), person(100, 'Han Jae')]),
  series(2, 'Blade River', [g('Action'), g('Murim')]),
  series(3, 'Hollow House', [g('Horror')]),
  series(4, 'Seven Brides', [g('Harem'), g('Comedy'), person(200, 'Kato Jun')]),
  series(5, 'Office Laughs', [g('Comedy')]),
  series(6, 'Unread', [g('Romance'), { key: 't:manhwa', label: 'Manhwa', w: 0.3, kind: 'type' }]),
];
const taste = (over: Partial<TasteInput>) => readerTaste({ items: ITEMS, touches: [], moods: SAFE, today: '2026-04-10', ...over });

describe('Your taste', () => {
  test('nothing read: nothing known', () => {
    assert.deepEqual(taste({}), { mood: null, moods: [], likes: [], against: [], people: [] });
  });

  test('genres by how much they count, strongest first, and the series each comes from', () => {
    const out = taste({
      touches: [read(1, 40, '2026-04-09T00:00:00Z', { rating: 90 }), read(2, 5, '2026-04-08T00:00:00Z'), read(3, 3, '2025-12-01T00:00:00Z')],
    });
    assert.equal(out.likes[0].weight, 1);
    assert.ok(out.likes.every((l, i) => i === 0 || l.weight <= out.likes[i - 1].weight));
    const murim = out.likes.find((l) => l.label === 'Murim')!;
    assert.deepEqual(
      murim.from.map((f) => f.title),
      ['Sword Saint', 'Blade River'],
    );
    assert.equal(murim.from[0].weight, 1);
    assert.deepEqual({ rating: murim.from[0].rating, last_at: murim.from[0].last_at }, { rating: 90, last_at: '2026-04-09T00:00:00Z' });
    assert.ok(!out.likes.some((l) => l.label === 'Romance'), 'nothing read of it');
  });

  test('recent: mostly from the last two weeks', () => {
    const out = taste({ touches: [read(1, 40, '2026-04-09T00:00:00Z'), read(3, 30, '2026-01-01T00:00:00Z')] });
    assert.equal(out.likes.find((l) => l.label === 'Murim')!.recent, true);
    assert.equal(out.likes.find((l) => l.label === 'Horror')!.recent, false);
  });

  test('a drop or a poor rating counts against, and is not a name they come back to', () => {
    const out = taste({
      touches: [read(1, 40, '2026-04-09T00:00:00Z'), read(4, 6, '2026-03-01T00:00:00Z', { dropped: true, rating: 20 })],
    });
    assert.deepEqual(out.against.map((l) => l.label).sort(), ['Comedy', 'Harem']);
    assert.ok(out.against.every((l) => l.weight < 0 && l.from[0].weight < 0 && l.from[0].dropped));
    assert.ok(!out.likes.some((l) => l.label === 'Harem'));
    assert.deepEqual(
      out.people.map((p) => p.name),
      ['Han Jae'],
    );
  });

  test('people stand apart, so they never crowd out the genres', () => {
    const out = taste({ touches: [read(1, 40, '2026-04-09T00:00:00Z')] });
    assert.deepEqual(out.people[0], { key: 'p:100', name: 'Han Jae', titles: ['Sword Saint'] });
    assert.ok(!out.likes.some((l) => l.label === 'Han Jae'));
    assert.equal(out.likes[0].weight, 1, 'measured against the strongest genre, not the person');
  });

  test('moods: the share of the last weeks each one fits, the clear one named', () => {
    const out = taste({ touches: [read(3, 10, '2026-04-05T00:00:00Z'), read(5, 2, '2026-04-01T00:00:00Z')] });
    assert.deepEqual(out.mood, { key: 'dark', label: 'Dark' });
    assert.equal(out.moods[0].key, 'dark');
    assert.ok(out.moods.every((m) => m.share > 0 && m.share <= 1));
    assert.deepEqual(taste({ touches: [read(3, 10, '2025-01-01T00:00:00Z')] }).moods, []);
  });
});

describe('/api/taste', async () => {
  const lib = makeLibrary();
  const chapter = (title: string, writer: string, genre: string) =>
    writeFileSync(
      join(lib, title, 'Chapter 1.cbz'),
      cbz(title, 4, { series: title, number: 1, writer, genre, age: title === 'Night Garden' ? 'Adults Only 18+' : undefined }),
    );
  chapter('Night Garden', 'Writer A', 'Romance');
  chapter('Tower of Tests', 'Writer B', 'Action, Drama');
  const r = await readerServer({ lib });
  after(() => r.close());
  const { admin, reader } = await twoUsers(r);
  await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });

  test('signed in only, and each reader sees their own', async () => {
    assert.equal((await r.call('GET', '/api/taste')).status, 401);
    assert.equal((await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3, completed: true } })).status, 200);
    const mine = await r.call('GET', '/api/taste', { token: reader });
    assert.equal(mine.status, 200);
    const from = mine.body.likes.flatMap((l: { from: { id: number }[] }) => l.from.map((f) => f.id));
    assert.equal(mine.body.likes[0].from[0].cover, '/api/series/3/cover');
    assert.equal(mine.body.people[0].name, 'Writer B');
    assert.equal(mine.body.people[0].person.name, 'Writer B');
    assert.ok(from.length && from.every((id: number) => id === 3), JSON.stringify(mine.body));
    const owner = await r.call('GET', '/api/taste', { token: admin });
    assert.ok(!JSON.stringify(owner.body.likes).includes('"id":3,'));
  });

  test('18+ series are left out for a reader who hides 18+, also what they read of them before', async () => {
    const chapter = r.app.db.prepare('SELECT id FROM lib_chapters WHERE series_id = 1 LIMIT 1').get() as { id: number };
    assert.equal((await r.call('PUT', `/api/progress/${chapter.id}`, { token: admin, body: { page: 1, completed: true } })).status, 200);
    const sees = async () => JSON.stringify((await r.call('GET', '/api/taste', { token: admin })).body).includes('Night Garden');
    assert.equal(await sees(), true);
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: false } });
    assert.equal(await sees(), false);
  });
});
