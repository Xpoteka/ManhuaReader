import type { SeriesCard } from '../api';
import { agenda, aheadHeading, chaptersLabel, entryNote, lateLine } from '../calendar';
import { dayHeading, dayLabel, groupByDay } from '../dates';
import {
  activeFilters,
  applyView,
  cardSubtitle,
  DEFAULT_VIEW,
  filterChoices,
  hasOwnLibrary,
  matches,
  NO_FILTERS,
  readFraction,
  sortSeries,
  withInLibrary,
} from '../library';
import { formatBytes, groupBySeries, pool } from '../offline-types';
import { load, loadRaw, save } from '../store';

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
  expect(sortSeries(list, 'title', '', false).map((s) => s.id)).toEqual([1, 2, 3]);
  expect(sortSeries(list, 'recent', '', false).map((s) => s.id)).toEqual([3, 1, 2]);
  expect(sortSeries(list, 'unread', '', false).map((s) => s.id)).toEqual([2, 3, 1]);
  expect(sortSeries(list, 'title', 'GAM', false).map((s) => s.id)).toEqual([3]);
  expect(sortSeries(list, 'title', '', true).map((s) => s.id)).toEqual([2, 3]);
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
  expect(ids({ sort: 'added' })).toEqual([2, 3, 1]);
  expect(ids({ sort: 'chapters' })).toEqual([3, 1, 2]);
  expect(ids({ filters: { ...NO_FILTERS, read: 'finished' } })).toEqual([1]);
  expect(ids({ filters: { ...NO_FILTERS, read: 'new' } })).toEqual([2]);
  expect(ids({ filters: { ...NO_FILTERS, read: 'reading' } })).toEqual([3]);
  expect(ids({ filters: { ...NO_FILTERS, released: 'day' } })).toEqual([1]);
  expect(ids({ filters: { ...NO_FILTERS, released: 'week' } })).toEqual([1, 3]);
  expect(ids({ filters: { ...NO_FILTERS, genres: ['Drama', 'Action'] } })).toEqual([1, 2, 3]);
  expect(ids({ filters: { ...NO_FILTERS, genres: ['Drama'], status: ['ongoing'] } })).toEqual([3]);
  expect(ids({ filters: { ...NO_FILTERS, types: ['manhwa'] } })).toEqual([1]);
  expect(matches({ ...list[0], updated_at: null }, { ...NO_FILTERS, released: 'month' }, now)).toBe(false);
  expect(activeFilters({ ...NO_FILTERS, genres: ['a', 'b'], read: 'new' })).toBe(2);
  const choices = filterChoices(list);
  expect(choices.genres[0]).toEqual(['Drama', 2]);
  expect(choices.types.map((t) => t[0])).toEqual(['manhua', 'manhwa', 'unknown']);
  expect(choices.status).toEqual([
    ['ongoing', 2],
    ['completed', 1],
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

test('calendar agenda: late first, then each day from today, then series on a break', () => {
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
  const out = agenda(cal, now);
  expect(out.map((s) => s.title)).toEqual(['Late', 'Today', 'Tomorrow', 'Saturday 12 December', 'On a break']);
  expect(out[1].data.map((x) => x.title)).toEqual(['Due', 'Known']);
  expect(lateLine(out[0].data[0] as never)).toBe('Chapter 61, 3 days late');
  expect(chaptersLabel([61, 62])).toBe('Chapters 61 and 62');
  expect(chaptersLabel([61, 62, 63])).toBe('Chapters 61 to 63');
  expect(chaptersLabel([10.5])).toBe('Chapter 10.5');
  expect(aheadHeading(at(6), now)).toBe('Today');
  expect(entryNote(e('x', 'estimate', at(8), { confidence: 'medium' }) as never, now).label).toBe('Maybe');
  expect(entryNote(e('x', 'estimate', at(5), { due: true }) as never, now).label).toBe('Due now');
  expect(entryNote(e('x', 'known', at(6, 1)) as never, now).label).toBe('Free now');
});
