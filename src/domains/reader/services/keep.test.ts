import { describe, expect, it } from 'vitest';

import type { Update } from '@/domains/calendar/model/types';
import { chaptersToKeep, shouldPollKeep } from './keep';

const update = (id: number, seriesId: number, completed = false): Update => ({
  id,
  number: id,
  title: null,
  label: `Chapter ${id}`,
  progress: completed ? { page: 3, pages: 4, completed: true, updated_at: '2026-12-06T10:00:00Z' } : null,
  series_id: seriesId,
  series_title: `Series ${seriesId}`,
  cover: '',
  downloaded_at: '2026-12-06T10:00:00Z',
});

describe('keep on this device', () => {
  it('saves unread new chapters of kept series that are not on the device yet', () => {
    const updates = [update(1, 10), update(2, 10, true), update(3, 20), update(4, 10), update(5, 10)];
    const state = (id: number) => (id === 4 ? 'done' : id === 5 ? 'queued' : 'none') as 'none' | 'queued' | 'downloading' | 'done';
    expect(chaptersToKeep(updates, { '10': true, '20': false }, state)).toEqual([{ chapterId: 1, label: 'Chapter 1', seriesTitle: 'Series 10' }]);
  });

  it('keeps nothing when no series is kept', () => {
    expect(chaptersToKeep([update(1, 10)], {}, () => 'none')).toEqual([]);
  });

  it('gates background polling off on cellular when wifiOnly is enabled, and when offline', () => {
    expect(shouldPollKeep(true, true, true)).toBe(false);
    expect(shouldPollKeep(true, false, true)).toBe(true);
    expect(shouldPollKeep(false, true, true)).toBe(true);
    expect(shouldPollKeep(false, false, false)).toBe(false);
  });
});
