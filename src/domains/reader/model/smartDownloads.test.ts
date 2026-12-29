import { describe, expect, it } from 'vitest';

import type { ChapterItem, SeriesCard } from '@/domains/series/model/types';
import { autoSavedBytes, mayAutoSave, type OfflineEntry } from './offline-types';
import { seriesToSmartSave, takeTurns, unreadToSave } from './smartDownloads';

const card = (id: number, over: Partial<SeriesCard> = {}): SeriesCard => ({
  id,
  title: `Series ${id}`,
  cover: '',
  type: null,
  status: 'ongoing',
  year: null,
  genres: [],
  adult: false,
  chapters: 10,
  read: 2,
  unread: 8,
  last_read_at: null,
  latest_chapter: 10,
  next: null,
  in_library: true,
  ...over,
});

const chapter = (id: number, number: number, completed = false): ChapterItem => ({
  id,
  number,
  title: null,
  label: `Chapter ${number}`,
  progress: completed ? { page: 3, pages: 3, completed: true, updated_at: null } : null,
  pages: 3,
  published_at: null,
});

describe('smart downloads: which series', () => {
  it('picks the series read most recently, then the newest arrivals, up to the count', () => {
    const cards = [
      card(1, { last_read_at: '2026-12-01T10:00:00Z' }),
      card(2, { last_read_at: '2026-12-10T10:00:00Z' }),
      card(3, { updated_at: '2026-12-15T10:00:00Z' }),
      card(4, { updated_at: '2026-12-16T10:00:00Z' }),
    ];
    expect(seriesToSmartSave(cards, 3).map((c) => c.id)).toEqual([2, 1, 4]);
  });

  it('leaves out series with nothing unread, finished or dropped ones, and series not in My library', () => {
    const cards = [
      card(1, { unread: 0 }),
      card(2, { my_status: 'completed' }),
      card(3, { my_status: 'dropped' }),
      card(4, { in_library: false }),
      card(5, { my_status: 'paused' }),
      card(6, { my_status: 'planning' }),
    ];
    expect(seriesToSmartSave(cards, 10).map((c) => c.id)).toEqual([5, 6]);
  });

  it('without a count: every series being read, not the ones never opened or paused', () => {
    const read = { last_read_at: '2026-12-01T10:00:00Z' };
    const cards = [card(1), card(2, read), card(3, { ...read, my_status: 'paused' }), card(4, { my_status: 'reading' }), card(5, { ...read, my_status: 'planning' })];
    expect(seriesToSmartSave(cards, 0).map((c) => c.id)).toEqual([2, 5, 4]);
  });
});

describe('smart downloads: which chapters', () => {
  it('saves unread chapters not on the device yet, in reading order', () => {
    const series = { title: 'Solo', chapter_list: [chapter(13, 3), chapter(11, 1, true), chapter(12, 2), chapter(14, 4), chapter(15, 5)] };
    const state = (id: number) => (id === 14 ? 'done' : id === 15 ? 'queued' : 'none') as 'none' | 'queued' | 'downloading' | 'done';
    expect(unreadToSave(series, state)).toEqual([
      { chapterId: 12, label: 'Chapter 2', seriesTitle: 'Solo' },
      { chapterId: 13, label: 'Chapter 3', seriesTitle: 'Solo' },
    ]);
  });

  it('takes turns between series, so each next chapter comes first', () => {
    const item = (s: string, n: number) => ({ chapterId: n, label: `Chapter ${n}`, seriesTitle: s });
    const a = [item('A', 1), item('A', 2), item('A', 3)];
    const b = [item('B', 11)];
    const c = [item('C', 21), item('C', 22)];
    expect(takeTurns([a, b, c]).map((x) => x.chapterId)).toEqual([1, 11, 21, 2, 22, 3]);
    expect(takeTurns([])).toEqual([]);
  });
});

describe('automatic saving: when a chapter may still be saved', () => {
  const entry = (chapterId: number, over: Partial<OfflineEntry> = {}): OfflineEntry => ({
    chapterId, seriesId: 1, seriesTitle: 'Solo', label: '', number: chapterId, pages: 1, bytes: 60 * 1024 ** 2, at: 0, version: '1', source: 'pinned', ...over,
  });
  const index = { '1': entry(1), '2': entry(2, { auto: true }), '3': entry(3, { source: 'ring' }) };
  const prefs = { autoSave: 'all', autoSaveMb: 500, wifiOnlySync: true };

  it('counts only what was saved by itself towards the limit', () => {
    expect(autoSavedBytes(index)).toBe(120 * 1024 ** 2);
    expect(mayAutoSave(prefs, index, false)).toBe(true);
    expect(mayAutoSave({ ...prefs, autoSaveMb: 100 }, index, false)).toBe(false);
    expect(mayAutoSave({ ...prefs, autoSaveMb: 0 }, index, false)).toBe(true);
  });
  it('stops when it is turned off, and on mobile data with "Wi-Fi only"', () => {
    expect(mayAutoSave({ ...prefs, autoSave: 'off' }, {}, false)).toBe(false);
    expect(mayAutoSave(prefs, {}, true)).toBe(false);
    expect(mayAutoSave({ ...prefs, wifiOnlySync: false }, {}, true)).toBe(true);
  });
});
