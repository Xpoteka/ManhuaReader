import { expect, test } from 'vitest';

import { byNewSeries, movesFor, type Merged } from './merged';
import type { OfflineEntry, OfflineIndex } from './offline-types';

const entry = (chapterId: number, seriesId: number): OfflineEntry => ({ chapterId, seriesId, seriesTitle: 'Old', label: '', number: 1, pages: 1, bytes: 1, at: 1, version: 'v' });
const index = (...list: OfflineEntry[]): OfflineIndex => Object.fromEntries(list.map((e) => [String(e.chapterId), e]));
const merged: Merged = { series: [{ from: 2, to: 1, title: 'Tower' }], chapters: [{ from: 22, to: 12 }, { from: 23, to: 13 }] };

test('saved chapters of a merged folder go along, under the number that shows', () => {
  const out = movesFor(index(entry(12, 1), entry(22, 2), entry(23, 2), entry(24, 2), entry(31, 3)), merged);
  // 22 is there as 12 already; 23 shows as 13 now; 24 is only in this folder and keeps its number
  expect(out.drop).toEqual([22]);
  expect(out.moves).toEqual([
    { from: 23, to: 13, seriesId: 1, seriesTitle: 'Tower' },
    { from: 24, to: 24, seriesId: 1, seriesTitle: 'Tower' },
  ]);
  expect(movesFor(index(entry(31, 3)), merged)).toEqual({ moves: [], drop: [] });
});

test('choices by series follow, but never over one made for the series that shows', () => {
  expect(byNewSeries({ '2': true, '3': false }, merged)).toEqual({ '1': true, '3': false });
  expect(byNewSeries({ '1': false, '2': true }, merged)).toEqual({ '1': false });
  const same = { '3': true };
  expect(byNewSeries(same, merged)).toBe(same);
});
