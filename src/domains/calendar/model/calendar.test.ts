import { expect, test } from 'vitest';

import type { SeriesCard } from '@/domains/series/model/types';
import { type AgendaRow, arrivedLine, chaptersLabel, dayTitle, entryNote, lateLine, nextRelease, timeline } from './calendar';
import { dayHeading, dayLabel, groupByDay } from '@/shared/lib/dates';
import {
  activeFilters,
  applyView,
  cardSubtitle,
  DEFAULT_VIEW,
  filterChoices,
  creditChoices,
  hasOwnLibrary,
  matches,
  type MyState,
  NO_FILTERS,
  myStateOf,
  readFraction,
  savedView,
  withInLibrary,
} from '@/domains/library/model/library';
import { formatBytes, groupBySeries, pool } from '@/domains/reader/model/offline-types';
import { load, loadRaw, save } from '@/shared/lib/store';

const card = (id: number, title: string, unread: number, last: string | null): SeriesCard => ({
  id,
  title,
  cover: '',
  type: null,
  status: 'ongoing',
  year: null,
  genres: [],
  adult: false,
  chapters: 5,
  read: 5 - unread,
  unread,
  last_read_at: last,
  latest_chapter: 5,
  next: null,
});

test('library search, unread filter and sorting', () => {
  const list = [card(1, 'Alpha', 0, '2026-01-02'), card(2, 'Beta', 3, null), card(3, 'Gamma', 1, '2026-02-01')];
  const ids = (v: Partial<typeof DEFAULT_VIEW>, q = '') => applyView(list, { ...DEFAULT_VIEW, ...v }, q).map((s) => s.id);
  expect(ids({})).toEqual([1, 2, 3]);
  expect(ids({}, 'GAM')).toEqual([3]);
  expect(ids({ filters: { ...NO_FILTERS, unread: true } })).toEqual([2, 3]);
  // Last read lists only what was read (1.14.0): Beta was never opened, either way round
  expect(ids({ sort: 'recent' })).toEqual([3, 1]);
  expect(ids({ sort: 'recent', reverse: true })).toEqual([1, 3]);
  // the search works with the filters and the sort (1.15.0): every word, any order, in the sort's order
  expect(ids({ sort: 'recent' }, 'a')).toEqual([3, 1, 2]); // a search still finds what was never read, after the rest
  expect(ids({ sort: 'recent', filters: { ...NO_FILTERS, unread: true } }, 'a')).toEqual([3, 2]);
  expect(ids({ reverse: true }, 'a')).toEqual([3, 2, 1]);
  expect(ids({}, 'ma gam')).toEqual([3]);
  expect(ids({}, 'gamma delta')).toEqual([]);
});

test('Just released goes by the date the newest chapter came out, New on the server by when it arrived (1.14.0)', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const list: SeriesCard[] = [
    // an old series, downloaded in bulk today: new on the server, released years ago
    { ...card(1, 'Alpha', 5, null), released_at: '2019-03-04', updated_at: '2026-12-08T10:00:00Z', added_at: '2026-12-08T09:00:00Z' },
    // a chapter out today, arrived an hour ago
    { ...card(2, 'Beta', 1, null), released_at: '2026-12-08', updated_at: '2026-12-08T11:00:00Z', added_at: '2026-01-01T00:00:00Z' },
    // out yesterday
    { ...card(3, 'Gamma', 1, null), released_at: '2026-12-07', updated_at: '2026-12-07T06:00:00Z', added_at: '2026-01-01T00:00:00Z' },
    // also out today, arrived before Beta's
    { ...card(4, 'Delta', 1, null), released_at: '2026-12-08T03:00:00.000Z', updated_at: '2026-12-08T04:00:00Z', added_at: '2026-01-01T00:00:00Z' },
    // no chapter says when it came out: last, whichever way round
    { ...card(5, 'Epsilon', 1, null), released_at: null, updated_at: '2026-12-08T11:30:00Z', added_at: '2026-12-08T11:30:00Z' },
  ];
  const ids = (v: Partial<typeof DEFAULT_VIEW>) => applyView(list, { ...DEFAULT_VIEW, ...v }, '', now).map((s) => s.id);
  expect(ids({ sort: 'released' })).toEqual([4, 2, 3, 1, 5]);
  expect(ids({ sort: 'released', reverse: true })).toEqual([1, 3, 2, 4, 5]);
  expect(ids({ sort: 'added' })).toEqual([5, 2, 1, 4, 3]);
  // the Released filter goes by the same date; a day without a time counts until it is over
  expect(ids({ filters: { ...NO_FILTERS, released: 'day' } })).toEqual([2, 3, 4]);
  expect(ids({ filters: { ...NO_FILTERS, released: 'week' } })).toEqual([2, 3, 4]);
  // a server before 1.14.0 doesn't say when chapters came out: as before, by when they arrived
  const old = list.map(({ released_at: _r, ...s }) => s);
  expect(applyView(old, { ...DEFAULT_VIEW, sort: 'released' }, '', now).map((s) => s.id)).toEqual([5, 2, 1, 4, 3]);
});

test('same day in Just released: what arrived last comes first', () => {
  const list: SeriesCard[] = [
    { ...card(1, 'Alpha', 1, null), released_at: '2026-12-08', updated_at: '2026-12-08T04:00:00Z' },
    { ...card(2, 'Beta', 1, null), released_at: '2026-12-08', updated_at: '2026-12-08T11:00:00Z' },
  ];
  expect(applyView(list, { ...DEFAULT_VIEW, sort: 'released' }).map((s) => s.id)).toEqual([2, 1]);
});

test('a view saved before 1.14.0: Reading and My status become one, Most unread is gone', () => {
  const old = (read: string, mine: string[] = [], sort = 'title') =>
    savedView({ sort, reverse: true, scope: 'mine', filters: { read, mine, released: 'week', status: ['ongoing'] } } as never);
  expect(old('unread').filters).toMatchObject({ unread: true, mine: [], released: 'week', status: ['ongoing'], staff: [], studios: [] });
  expect(old('new').filters.mine).toEqual(['new', 'planning']);
  expect(old('reading', ['paused', 'reading']).filters.mine).toEqual(['paused', 'reading']);
  expect(old('finished').filters.mine).toEqual(['completed']);
  expect(old('any', ['dropped']).filters).toMatchObject({ unread: false, mine: ['dropped'] });
  expect('read' in old('unread').filters).toBe(false);
  expect(old('any').scope).toBe('mine');
  expect([old('any', [], 'unread').sort, old('any', [], 'unread').reverse]).toEqual(['title', false]);
  expect([old('any', [], 'chapters').sort, old('any', [], 'chapters').reverse]).toEqual(['chapters', true]);
  expect(savedView(undefined)).toEqual(DEFAULT_VIEW);
});

test('library filters and sorts', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const list: SeriesCard[] = [
    {
      ...card(1, 'Alpha', 0, '2026-01-02'),
      type: 'Manhwa',
      genres: ['Action'],
      updated_at: '2026-12-06T08:00:00Z',
      added_at: '2026-01-01T00:00:00Z',
      chapters: 5,
    },
    {
      ...card(2, 'Beta', 5, null),
      status: 'Completed',
      type: 'manhua',
      genres: ['Romance', 'Drama'],
      updated_at: '2026-11-01T00:00:00Z',
      added_at: '2026-12-01T00:00:00Z',
    },
    { ...card(3, 'Gamma', 2, '2026-02-01'), genres: ['Drama'], updated_at: '2026-12-02T00:00:00Z', added_at: '2026-06-01T00:00:00Z', chapters: 40 },
  ];
  const ids = (v: Partial<typeof DEFAULT_VIEW>, q = '') => applyView(list, { ...DEFAULT_VIEW, ...v }, q, now).map((s) => s.id);
  expect(ids({ sort: 'released' })).toEqual([1, 3, 2]);
  expect(ids({ sort: 'released', reverse: true })).toEqual([2, 3, 1]);
  expect(ids({ sort: 'added' })).toEqual([1, 3, 2]);
  expect(ids({ sort: 'chapters' })).toEqual([3, 1, 2]);
  // not in My library: what was read says where the reader stands
  expect(ids({ filters: { ...NO_FILTERS, mine: ['new'] } })).toEqual([2]);
  expect(ids({ filters: { ...NO_FILTERS, mine: ['reading'] } })).toEqual([1, 3]); // all of Alpha is read, but it is still coming out
  expect(ids({ filters: { ...NO_FILTERS, mine: ['reading'], unread: true } })).toEqual([3]);
  expect(ids({ filters: { ...NO_FILTERS, released: 'day' } })).toEqual([1]);
  expect(ids({ filters: { ...NO_FILTERS, released: 'week' } })).toEqual([1, 3]);
  expect(ids({ filters: { ...NO_FILTERS, genres: ['Drama', 'Action'] } })).toEqual([1, 2, 3]);
  expect(ids({ filters: { ...NO_FILTERS, genres: ['Drama'], status: ['ongoing'] } })).toEqual([3]);
  expect(ids({ filters: { ...NO_FILTERS, types: ['manhwa'] } })).toEqual([1]);
  expect(matches({ ...list[0], updated_at: null }, { ...NO_FILTERS, released: 'month' }, now)).toBe(false);
  expect(activeFilters({ ...NO_FILTERS, genres: ['a', 'b'], mine: ['new', 'reading'], unread: true })).toBe(3);
  const choices = filterChoices(list);
  expect(choices.genres[0]).toEqual(['Drama', 2]);
  expect(choices.types.map((t) => t[0])).toEqual(['manhua', 'manhwa', 'unknown']);
  expect(choices.status).toEqual([
    ['ongoing', 2],
    ['completed', 1],
  ]);
});

test('the My status filter', () => {
  const list: SeriesCard[] = [
    { ...card(1, 'Alpha', 0, null), my_status: 'completed' },
    { ...card(2, 'Beta', 5, null), my_status: 'planning' },
    { ...card(3, 'Gamma', 2, null), my_status: 'reading' },
    { ...card(4, 'Delta', 2, null), my_status: 'reading' },
    card(5, 'Epsilon', 1, null), // not in My library, four of five read
    card(6, 'Zeta', 5, null), // not in My library, never opened
    { ...card(7, 'Eta', 0, null), status: 'Completed' }, // not in My library, a finished series read to its end
  ];
  const ids = (mine: MyState[]) => applyView(list, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, mine } }).map((s) => s.id);
  // one filter for where the reader stands (1.14.0): their status in My library, else what they read
  expect(ids(['reading'])).toEqual([3, 4, 5]);
  expect(ids(['planning', 'completed'])).toEqual([1, 2, 7]);
  expect(ids(['new'])).toEqual([6]);
  expect(ids([])).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(activeFilters({ ...NO_FILTERS, mine: ['dropped'] })).toBe(1);
  // views saved before 1.7.0 have no `mine`
  const { mine: _, ...old } = NO_FILTERS;
  expect(applyView(list, { ...DEFAULT_VIEW, filters: old }).length).toBe(7);
  // every card counts once
  expect(filterChoices(list).mine).toEqual([
    ['reading', 3],
    ['planning', 1],
    ['completed', 2],
    ['new', 1],
  ]);
  // on the shelf with nothing read and no status from the server (an older one): Plan to read
  expect(myStateOf({ ...card(8, 'Theta', 5, null), in_library: true })).toBe('planning');
  // the reader's own status wins over what they read
  expect(myStateOf({ ...card(9, 'Iota', 0, null), status: 'Completed', my_status: 'dropped' })).toBe('dropped');
});

test('the Staff and the Studios filters', () => {
  const list: SeriesCard[] = [
    { ...card(1, 'Alpha', 0, null), people: [10, 20, 30] },
    { ...card(2, 'Beta', 5, null), people: [10, 21] },
    { ...card(3, 'Gamma', 2, null), people: [11] },
    card(4, 'Delta', 2, null), // nobody credited
  ];
  const writer = { name: 'Writer A', ids: [10] };
  const other = { name: 'Other', ids: [11] };
  const studio = { name: 'Studio X', ids: [20, 21] }; // two artists of one studio
  const publisher = { name: 'Big Webtoon', ids: [30] };
  const ids = (f: Partial<typeof NO_FILTERS>) => applyView(list, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, ...f } }).map((s) => s.id);
  expect(ids({ staff: [writer] })).toEqual([1, 2]);
  expect(ids({ staff: [writer, other] })).toEqual([1, 2, 3]); // any of them
  expect(ids({ studios: [publisher] })).toEqual([1]);
  expect(ids({ studios: [studio] })).toEqual([1, 2]);
  expect(ids({ staff: [other], studios: [studio] })).toEqual([]); // both kinds have to match
  expect(activeFilters({ ...NO_FILTERS, staff: [writer, other], studios: [studio] })).toBe(2);
  // the choices: who is credited on these cards, the most credited first, a studio's series counted once
  expect(creditChoices([other, writer, { name: 'Elsewhere', ids: [99] }], list).map((c) => [c.who.name, c.count])).toEqual([
    ['Writer A', 2],
    ['Other', 1],
  ]);
  expect(creditChoices([publisher, studio], [...list, { ...card(5, 'Epsilon', 1, null), people: [20, 21] }]).map((c) => [c.who.name, c.count])).toEqual([
    ['Studio X', 3],
    ['Big Webtoon', 1],
  ]);
});

test('own library support, optimistic toggles and card lines', () => {
  const old = card(1, 'Alpha', 0, null);
  expect(hasOwnLibrary([old])).toBe(false);
  expect(hasOwnLibrary([])).toBe(true);
  const fresh = { ...old, in_library: false };
  expect(hasOwnLibrary([fresh])).toBe(true);
  expect(withInLibrary([fresh, card(2, 'Beta', 1, null)], 1, true).map((s) => s.in_library)).toEqual([true, undefined]);
  expect(cardSubtitle(card(1, 'A', 3, null))).toBe('3 unread');
  expect(cardSubtitle(card(1, 'A', 0, null))).toBe('5 chapters');
  expect(cardSubtitle({ ...card(1, 'A', 0, null), chapters: 1 })).toBe('1 chapter');
  expect(cardSubtitle({ ...card(1, 'A', 0, null), chapters: 0 })).toBe('No chapters yet');
  expect(readFraction(card(1, 'A', 1, null))).toBe(0.8);
  expect(readFraction({ read: 0, chapters: 0 })).toBe(0);
});

test('day labels and grouping', () => {
  const now = new Date(2026, 11, 5, 15);
  expect(dayLabel(new Date(2026, 11, 5, 1).toISOString(), now)).toBe('Today');
  expect(dayLabel(new Date(2026, 11, 4, 23).toISOString(), now)).toBe('Yesterday');
  expect(dayLabel(null, now)).toBe('Earlier');
  expect(dayHeading(new Date(2026, 11, 3, 12).toISOString(), now)).toBe('Thursday 3 December');
  expect(dayHeading(new Date(2025, 11, 3, 12).toISOString(), now)).toBe('Wednesday 3 December 2025');
  expect(dayHeading(new Date(2026, 11, 4, 12).toISOString(), now)).toBe('Yesterday');
  const groups = groupByDay(
    [new Date(2026, 11, 5, 9), new Date(2026, 11, 5, 8), new Date(2026, 11, 4, 8)].map((d) => d.toISOString()),
    (x) => x,
    now,
  );
  expect(groups.map((g) => [g.title, g.data.length])).toEqual([
    ['Today', 2],
    ['Yesterday', 1],
  ]);
});

test('offline index grouping and sizes', () => {
  const e = (chapterId: number, seriesId: number, seriesTitle: string, number: number) => ({
    chapterId,
    seriesId,
    seriesTitle,
    label: `Chapter ${number}`,
    number,
    pages: 3,
    bytes: 1000,
    at: 0,
    version: 'v',
  });
  const groups = groupBySeries({ '1': e(1, 2, 'Zeta', 2), '2': e(2, 2, 'Zeta', 1), '3': e(3, 1, 'Alpha', 1) });
  expect(groups.map((g) => g.seriesTitle)).toEqual(['Alpha', 'Zeta']);
  expect(groups[1].chapters.map((c) => c.number)).toEqual([1, 2]);
  expect(groups[1].bytes).toBe(2000);
  expect([500, 2048, 5 * 1024 ** 2, 3 * 1024 ** 3].map(formatBytes)).toEqual(['500 B', '2 KB', '5.0 MB', '3.00 GB']);
});

test('pool limits parallel work and stops at an error', async () => {
  let running = 0;
  let peak = 0;
  const done: number[] = [];
  await pool([1, 2, 3, 4, 5], 2, async (n) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 1));
    done.push(n);
    running--;
  });
  expect(peak).toBe(2);
  expect(done.sort()).toEqual([1, 2, 3, 4, 5]);
  await expect(
    pool([1, 2, 3], 1, async (n) => {
      if (n === 2) throw new Error('boom');
    }),
  ).rejects.toThrow('boom');
  const ac = new AbortController();
  ac.abort();
  await expect(pool([1], 1, async () => {}, ac.signal)).rejects.toThrow('Cancelled');
});

test('device storage keeps JSON and merges defaults', async () => {
  await save('k', { a: 2 });
  expect(await load('k', { a: 1, b: 1 })).toEqual({ a: 2, b: 1 });
  expect(await loadRaw('missing', 5)).toBe(5);
  await save('k', null);
  expect(await loadRaw('k', 'gone')).toBe('gone');
});

test('agenda: what arrived above Today, late and due today in it, the days ahead below, then series on a break', () => {
  const now = new Date(2026, 11, 6, 12);
  const at = (d: number, h = 9) => new Date(2026, 11, d, h).toISOString();
  const e = (title: string, kind: string, when: string, extra = {}) => ({
    title,
    kind,
    at: when,
    status: 'on_schedule',
    numbers: [5],
    series_id: 1,
    scraper_series_id: 1,
    cover: null,
    ...extra,
  });
  const cal = {
    connected: true,
    entries: [
      e('Old', 'released', at(4)),
      e('Due', 'estimate', at(5), { due: true }),
      e('Missed guess', 'estimate', at(3)),
      e('Late one', 'late', at(2)),
      e('Tomorrow', 'estimate', at(7), { confidence: 'high' }),
      e('Known', 'known', at(6, 18)),
      e('Later', 'estimate', at(12), { confidence: 'low' }),
    ],
    watch: [
      { title: 'Late one', status: 'delayed', series_id: 2, scraper_series_id: 2, cover: null, overdue_days: 3.4, next_chapter: 61 },
      { title: 'Resting', status: 'hiatus', series_id: 3, scraper_series_id: 3, cover: null },
    ],
  };
  const g = (id: number, count: number, first: number, last: number, mine = false) => ({
    series_id: id,
    series_title: `S${id}`,
    cover: '',
    adult: false,
    in_library: mine,
    at: '',
    count,
    first: { id: 1, number: first, title: null, label: `Chapter ${first}`, progress: null },
    last: { id: 2, number: last, title: null, label: `Chapter ${last}`, progress: null },
    unread: count,
  });
  const past = [
    { day: '2026-12-06', items: [g(7, 1, 3, 3)] },
    { day: '2026-12-04', items: [g(8, 50, 1, 50), g(9, 2, 4, 5, true)] },
    { day: '2026-11-30', items: [g(10, 1, 1, 1)] },
  ];
  const out = timeline(past, cal as never, now);
  expect(out.map((s) => s.title)).toEqual(['Monday 30 November', 'Friday 4 December', 'Today', 'Tomorrow', 'Saturday 12 December', 'On a break']);
  expect(out.map((s) => s.when)).toEqual(['past', 'past', 'today', 'future', 'future', 'break']);
  // your library's series first on a day
  expect(out[1].rows.map((r) => (r.type === 'arrived' ? r.g.series_id : 0))).toEqual([9, 8]);
  expect(out[2].rows.map((r) => r.type)).toEqual(['arrived', 'late', 'due', 'due']);
  expect(out[2].rows.map((r) => (r.type === 'due' ? r.e.title : r.type === 'late' ? r.w.title : 'S7'))).toEqual(['S7', 'Late one', 'Due', 'Known']);
  expect(lateLine((out[2].rows[1] as Extract<AgendaRow, { type: 'late' }>).w)).toBe('Chapter 61, 3 days late');
  expect(arrivedLine(g(8, 50, 1, 50))).toBe('Chapters 1 to 50');
  expect(arrivedLine(g(9, 2, 4, 5))).toBe('Chapters 4 and 5');
  expect(arrivedLine(g(7, 1, 3, 3))).toBe('Chapter 3');
  // the line above the agenda: the next one that has a time to wait for, not what is due or late already
  expect(nextRelease(out, now)).toEqual({ section: 'today', row: `e1-${at(6, 18)}`, title: 'Known', what: 'Chapter 5', when: 'today' });
  expect(nextRelease(out, new Date(2026, 11, 6, 20))).toMatchObject({ title: 'Tomorrow', when: 'tomorrow' });
  expect(nextRelease(timeline([], null, now), now)).toBeNull();
  // without ManhuaScraper: what arrived and an empty Today to open on
  expect(timeline([], null, now).map((s) => s.title)).toEqual(['Today']);
  expect(dayTitle('2026-12-05', now)).toBe('Yesterday');
  expect(chaptersLabel([61, 62])).toBe('Chapters 61 and 62');
  expect(chaptersLabel([61, 62, 63])).toBe('Chapters 61 to 63');
  expect(chaptersLabel([10.5])).toBe('Chapter 10.5');
  expect(entryNote(e('x', 'estimate', at(8), { confidence: 'medium' }) as never, now).label).toBe('Maybe');
  expect(entryNote(e('x', 'estimate', at(5), { due: true }) as never, now).label).toBe('Due now');
  expect(entryNote(e('x', 'known', at(6, 1)) as never, now).label).toBe('Free now');
});
