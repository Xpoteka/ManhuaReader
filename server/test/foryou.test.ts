/** 1.23.0: For you, Discover picked for each reader (foryou.ts, /api/for-you). */
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';

import { forYou, type ForYouInput, guessMood, type Item, MOODS, seasonsOn, type Touch, type Trait } from '../foryou.ts';
import { readerServer, twoUsers } from './helpers.ts';

const g = (label: string): Trait => ({ key: `g:${label.toLowerCase()}`, label, w: 1, kind: 'genre' });
const person = (id: number, label: string): Trait => ({ key: `p:${id}`, label, w: 1.5, kind: 'person' });

function series(id: number, title: string, traits: Trait[], more: Partial<Item> = {}): Item {
  return { domain: 'series', id, title, traits, year: 2020, added_at: '2026-01-01T00:00:00Z', popularity: null, ...more };
}
function read(id: number, chapters: number, lastAt: string | null, more: Partial<Touch> = {}): Touch {
  return { domain: 'series', id, read: chapters, last_at: lastAt, finished: false, rating: null, saved: false, dropped: false, opens: 0, ...more };
}
const SAFE = MOODS.filter((m) => !m.adult);
const run = (over: Partial<ForYouInput>) => forYou({ items: [], touches: [], signals: [], moods: SAFE, today: '2026-04-10', limit: 20, ...over });

// a server of six series: two murim, two romance, a horror, a comedy
const ITEMS = [
  series(1, 'Sword Saint', [g('Action'), g('Martial Arts'), g('Murim'), person(100, 'Han Jae')]),
  series(2, 'Blade River', [g('Action'), g('Martial Arts'), g('Murim')]),
  series(3, 'Second Sky', [g('Action'), g('Martial Arts'), person(100, 'Han Jae')]),
  series(4, 'Paper Hearts', [g('Romance'), g('Drama')]),
  series(5, 'Love Letter Club', [g('Romance'), g('Comedy')]),
  series(6, 'Hollow House', [g('Horror'), g('Supernatural')]),
  series(7, 'Office Laughs', [g('Comedy'), g('Slice of Life')]),
];

describe('For you picks', () => {
  test('what was read lately and staff come first, with why', () => {
    const out = run({ items: ITEMS, touches: [read(1, 40, '2026-04-08T10:00:00Z')] });
    const ids = out.series.map((p) => p.id);
    assert.ok(!ids.includes(1), 'what was read is not a pick');
    assert.deepEqual(ids.slice(0, 2).sort(), [2, 3]);
    assert.equal(out.series.find((p) => p.id === 3)?.reason, 'By Han Jae');
    assert.equal(out.series.find((p) => p.id === 2)?.reason, 'Like Sword Saint');
  });

  test('lately counts more than long ago', () => {
    const out = run({ items: ITEMS, touches: [read(4, 8, '2025-01-01T00:00:00Z'), read(6, 8, '2026-04-09T00:00:00Z')] });
    // Hollow House (read yesterday) beats Paper Hearts (a year and more ago) for the things like them
    const at = (id: number) => out.series.findIndex((p) => p.id === id);
    assert.ok(out.series.every((p) => p.id !== 4 && p.id !== 6));
    assert.ok(at(5) > -1);
  });

  test('a poor rating or a drop counts against what is like it', () => {
    const liked = run({ items: ITEMS, touches: [read(4, 5, '2026-04-08T00:00:00Z', { rating: 90 })] });
    const disliked = run({ items: ITEMS, touches: [read(4, 5, '2026-04-08T00:00:00Z', { rating: 10, dropped: true, saved: true })] });
    assert.equal(liked.series[0].id, 5);
    assert.notEqual(disliked.series[0].id, 5);
  });

  test('the mood is guessed from the last weeks, never asked', () => {
    const items = new Map(ITEMS.map((i) => [`series:${i.id}`, i]));
    const m = guessMood(items, [read(4, 10, '2026-04-05T00:00:00Z'), read(5, 6, '2026-04-07T00:00:00Z')], new Date('2026-04-10T12:00:00Z'), SAFE);
    assert.equal(m?.key, 'romantic');
    assert.equal(guessMood(items, [read(4, 10, '2025-01-01T00:00:00Z')], new Date('2026-04-10T12:00:00Z'), SAFE), null);
    const out = run({ items: ITEMS, touches: [read(4, 10, '2026-04-05T00:00:00Z')] });
    assert.deepEqual(out.mood, { key: 'romantic', label: 'Romantic' });
  });

  test('of a book series only the next volume, never book 2 or 4 before book 1', () => {
    const vol = (id: number, n: number | null, kind = 'ebook', title = `Carl ${id}`): Item => ({ ...series(id, title, [g('LitRPG')]), domain: 'book', kind, series: 'Carl', series_index: n });
    const items = [vol(1, 1), vol(2, 2), vol(4, 4), vol(11, 1, 'audiobook'), vol(12, 2, 'audiobook')];
    const ids = (touches: Touch[], list = items) => {
      const out = run({ items: list, touches });
      return [out.ebooks.map((p) => p.id), out.audiobooks.map((p) => p.id)];
    };
    const touch = (id: number, more: Partial<Touch>): Touch => ({ ...read(id, 1, '2026-04-08T00:00:00Z', more), domain: 'book' });
    assert.deepEqual(ids([]), [[1], [11]]);
    assert.deepEqual(ids([touch(1, { finished: true })]), [[2], [12]], 'finished in one format, the next in both');
    assert.deepEqual(ids([touch(1, {})]), [[], []], 'open: nothing until it is finished');
    assert.deepEqual(ids([touch(2, { finished: true })]), [[], []], 'book 3 is not here: not 4');
    assert.deepEqual(ids([], [vol(2, 2), vol(4, 4)]), [[], []]);
    assert.deepEqual(ids([], [vol(1, null, 'ebook', 'Carl, Vol. 1'), vol(2, null, 'ebook', 'Carl, Vol. 2')]), [[1], []]);
  });

  test('time of year: Halloween in October, winter in December, over New Year', () => {
    assert.deepEqual(
      seasonsOn('2026-10-15').map((s) => s.key),
      ['halloween'],
    );
    assert.deepEqual(
      seasonsOn('2027-01-02').map((s) => s.key),
      ['winter'],
    );
    assert.deepEqual(
      seasonsOn('2026-02-10').map((s) => s.key),
      ['lunar', 'valentine'],
    );
    assert.deepEqual(seasonsOn('2026-04-10'), []);
    const out = run({ items: ITEMS, today: '2026-10-15' });
    assert.equal(out.series[0].id, 6);
    assert.equal(out.series[0].reason, 'Halloween pick');
    assert.deepEqual(out.season, { key: 'halloween', label: 'Halloween pick' });
  });

  test('anniversaries: 5, 10, 15 years old this year', () => {
    const items = [series(1, 'Old Classic', [g('Drama')], { year: 2016 }), series(2, 'Plain', [g('Drama')], { year: 2019 })];
    const out = run({ items, today: '2026-04-10' });
    assert.deepEqual(out.series[0], { id: 1, reason: '10 years old this year' });
  });

  test('picks scrolled past on many days sink; opened lately rise; opened long ago and left unread sink', () => {
    const touches = [read(1, 40, '2026-04-08T10:00:00Z')];
    const base = run({ items: ITEMS, touches });
    const [first, second] = base.series.map((p) => p.id);
    const skipped = run({ items: ITEMS, touches, signals: [{ domain: 'series', id: first, shown_days: 9, opens: 0, opened_at: null }] });
    assert.notEqual(skipped.series[0].id, first);
    const opened = run({ items: ITEMS, touches, signals: [{ domain: 'series', id: second, shown_days: 2, opens: 1, opened_at: '2026-04-09T20:00:00Z' }] });
    assert.equal(opened.series[0].id, second);
    const left = run({ items: ITEMS, touches, signals: [{ domain: 'series', id: first, shown_days: 2, opens: 1, opened_at: '2026-03-01T00:00:00Z' }] });
    assert.notEqual(left.series[0].id, first);
  });

  test('one pick in five is something different, and near ties change with the day', () => {
    const many = [series(1, 'Seed', [g('Murim')]), ...Array.from({ length: 12 }, (_, i) => series(10 + i, `Murim ${i}`, [g('Murim')]))];
    many.push(series(50, 'Brand New Comedy', [g('Comedy')], { added_at: new Date().toISOString(), popularity: 50_000 }));
    const out = run({ items: many, touches: [read(1, 30, '2026-04-09T00:00:00Z')], limit: 10 });
    assert.ok(
      out.series.slice(0, 5).some((p) => p.id === 50),
      JSON.stringify(out.series),
    );
    const other = run({ items: many, touches: [read(1, 30, '2026-04-09T00:00:00Z')], limit: 10, today: '2026-04-11' });
    assert.notDeepEqual(
      out.series.map((p) => p.id),
      other.series.map((p) => p.id),
    );
    // with nothing else in sight, the fifth is still something different
    const murim = many.filter((i) => i.id !== 50);
    murim.push(series(51, 'Quiet Comedy', [g('Comedy')]));
    assert.equal(
      run({ items: murim, touches: [read(1, 30, '2026-04-09T00:00:00Z')], limit: 10 }).series.filter((p) => p.reason === 'Something different').length,
      1,
    );
    // nothing read yet: nothing to be different from
    assert.ok(!run({ items: many, limit: 10 }).series.some((p) => p.reason === 'Something different'));
  });

  test('books: the next one of a series comes first, by kind', () => {
    const book = (id: number, title: string, kind: string, s: string | null, index: number | null, traits: Trait[]): Item => ({
      domain: 'book',
      id,
      title,
      traits: [...traits, ...(s ? [{ key: `s:${s.toLowerCase()}`, label: s, w: 2, kind: 'series' as const }] : [])],
      year: 2020,
      added_at: '2026-01-01T00:00:00Z',
      popularity: null,
      kind,
      series: s,
      series_index: index,
    });
    const items = [
      book(1, 'Carl One', 'ebook', 'Carl', 1, [g('Fantasy')]),
      book(2, 'Carl Two', 'ebook', 'Carl', 2, [g('Fantasy')]),
      book(3, 'Other', 'ebook', null, null, [g('Fantasy')]),
      book(4, 'Carl Two', 'audiobook', 'Carl', 2, [g('Fantasy')]),
    ];
    const out = run({
      items,
      touches: [{ domain: 'book', id: 1, read: 6, last_at: '2026-04-01T00:00:00Z', finished: true, rating: null, saved: false, dropped: false, opens: 0 }],
    });
    assert.deepEqual(out.ebooks[0], { id: 2, reason: 'Next in Carl' });
    assert.deepEqual(out.audiobooks, [{ id: 4, reason: 'Next in Carl' }]);
    assert.deepEqual(out.series, []);
  });

  test('no more than two in a row because of the same series', () => {
    const many = [series(1, 'Seed', [g('Murim'), g('Martial Arts')]), ...[2, 3, 4, 5].map((i) => series(i, `Murim ${i}`, [g('Murim'), g('Martial Arts')]))];
    many.push(series(8, 'Funny', [g('Comedy'), g('Gag')]), series(9, 'Also Funny', [g('Comedy'), g('Gag')]));
    const out = run({ items: many, touches: [read(1, 30, '2026-04-09T00:00:00Z'), read(8, 3, '2026-03-20T00:00:00Z')] });
    assert.deepEqual(
      out.series.slice(0, 2).map((p) => p.reason),
      ['Like Seed', 'Like Seed'],
    );
    assert.equal(out.series[2].id, 9, JSON.stringify(out.series));
  });
});

describe('/api/for-you', async () => {
  const r = await readerServer();
  after(() => r.close());
  const { admin, reader } = await twoUsers(r);
  // the owner sees 18+, alice (a reader who may not) doesn't
  await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });

  test('each reader gets their own picks, without 18+ for those who hide it', async () => {
    const mine = await r.call('GET', '/api/for-you?today=2026-12-11', { token: reader });
    assert.equal(mine.status, 200);
    // Waiting has no chapters; Night Garden is 18+
    assert.deepEqual(mine.body.series.map((p: { id: number }) => p.id).sort(), [2, 3]);
    const owner = await r.call('GET', '/api/for-you', { token: admin });
    assert.ok(owner.body.series.some((p: { id: number }) => p.id === 1));
  });

  test('reading a series takes it out and leans on it', async () => {
    const before = await r.call('GET', '/api/for-you', { token: reader });
    assert.ok(before.body.series.some((p: { id: number }) => p.id === 3));
    assert.equal((await r.call('PUT', '/api/progress/30', { token: reader, body: { page: 3, completed: true } })).status, 200);
    const after = await r.call('GET', '/api/for-you', { token: reader });
    assert.deepEqual(
      after.body.series.map((p: { id: number }) => p.id),
      [2],
    );
    // the owner's picks don't change with alice's reading
    const owner = await r.call('GET', '/api/for-you', { token: admin });
    assert.ok(owner.body.series.some((p: { id: number }) => p.id === 3));
  });

  test('what the apps saw is kept without asking: shown once a day, opens; 18+ let go for those who hide it', async () => {
    const ev = await r.call('POST', '/api/for-you/events', {
      token: reader,
      body: {
        events: [
          { type: 'shown', item: 'series', id: 2 },
          { type: 'shown', item: 'series', id: 2 },
          { type: 'open', item: 'series', id: 2 },
          { type: 'open', item: 'series', id: 1 },
          { type: 'hide', item: 'series', id: 2 },
          { type: 'shown', item: 'book', id: 999 },
        ],
      },
    });
    assert.deepEqual(ev.body, { recorded: 3 });
    const row = r.app.db.prepare("SELECT shown_days, opens FROM discover_signals WHERE item = 'series' AND item_id = 2").get() as {
      shown_days: number;
      opens: number;
    };
    assert.deepEqual({ ...row }, { shown_days: 1, opens: 1 });
    assert.equal(r.app.db.prepare('SELECT COUNT(*) AS n FROM discover_signals WHERE item_id = 1').get()!.n, 0);
    assert.equal((await r.call('POST', '/api/for-you/events', { token: reader, body: { events: 'x' } })).status, 400);
    // nothing for the reader to set
    assert.equal((await r.call('PUT', '/api/for-you/mood', { token: reader, body: { mood: 'cozy' } })).status, 404);
  });
});
