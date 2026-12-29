import { describe, expect, it } from 'vitest';

import type { OfflineEntry } from './offline-types';
import { savedSeries } from './savedSeries';

const entry = (chapterId: number, number: number, seriesId = 7): OfflineEntry => ({
  chapterId,
  seriesId,
  seriesTitle: 'Solo',
  label: `Chapter ${number}`,
  number,
  pages: 20,
  bytes: 1000,
  at: 1,
  version: 'v',
});
const done = { page: 19, offset: null, pages: 20, completed: true, updated_at: null };

describe('savedSeries', () => {
  it('is nothing when nothing of the series is saved', () => {
    expect(savedSeries(7, [entry(1, 1, 8)])).toBeNull();
  });

  it('lists the saved chapters of the series in reading order', () => {
    const s = savedSeries(7, [entry(3, 3), entry(9, 1, 8), entry(1, 1)])!;
    expect(s.title).toBe('Solo');
    expect(s.chapter_list.map((c) => c.id)).toEqual([1, 3]);
    expect(s.chapters).toBe(2);
    expect(s.next?.id).toBe(1);
  });

  it('takes the name, the volume and the place from the saved copy', () => {
    const s = savedSeries(7, [entry(1, 1), entry(2, 2)], new Map([[1, { title: 'Dawn', volume: '1', progress: done }]]))!;
    expect(s.chapter_list[0]).toMatchObject({ title: 'Dawn', volume: '1' });
    expect(s).toMatchObject({ read: 1, unread: 1 });
    expect(s.next?.id).toBe(2);
  });
});
