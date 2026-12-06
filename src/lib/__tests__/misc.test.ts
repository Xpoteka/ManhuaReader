import type { SeriesCard } from '../api';
import { dayHeading, dayLabel, groupByDay } from '../dates';
import { cardSubtitle, hasOwnLibrary, readFraction, sortSeries, withInLibrary } from '../library';
import { formatBytes, groupBySeries, pool } from '../offline-types';
import { load, loadRaw, save } from '../store';

const card = (id: number, title: string, unread: number, last: string | null): SeriesCard => ({
  id, title, cover: '', type: null, status: 'ongoing', year: null, genres: [], adult: false,
  chapters: 5, read: 5 - unread, unread, last_read_at: last, latest_chapter: 5, next: null,
});

test('library search, unread filter and sorting', () => {
  const list = [card(1, 'Alpha', 0, '2026-01-02'), card(2, 'Beta', 3, null), card(3, 'Gamma', 1, '2026-02-01')];
  expect(sortSeries(list, 'title', '', false).map((s) => s.id)).toEqual([1, 2, 3]);
  expect(sortSeries(list, 'recent', '', false).map((s) => s.id)).toEqual([3, 1, 2]);
  expect(sortSeries(list, 'unread', '', false).map((s) => s.id)).toEqual([2, 3, 1]);
  expect(sortSeries(list, 'title', 'GAM', false).map((s) => s.id)).toEqual([3]);
  expect(sortSeries(list, 'title', '', true).map((s) => s.id)).toEqual([2, 3]);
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
    chapterId, seriesId, seriesTitle, label: `Chapter ${number}`, number, pages: 3, bytes: 1000, at: 0, version: 'v',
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
  await expect(pool([1, 2, 3], 1, async (n) => { if (n === 2) throw new Error('boom'); })).rejects.toThrow('boom');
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
