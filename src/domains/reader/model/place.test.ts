import { describe, expect, test } from 'vitest';

import { type KeptPlace, openingPlace, withPlaces } from './place';
import type { Progress } from './types';

const T = Date.parse('2026-12-25T12:00:00Z');
const at = (min: number) => new Date(T + min * 60_000).toISOString();
const server = (page: number, min: number, completed = false): Progress => ({ page, offset: 0.5, pages: 20, completed, updated_at: at(min) });
const kept = (page: number, min: number, sent = false): KeptPlace => ({ page, offset: 0.25, pages: 20, at: T + min * 60_000, sent });

describe('openingPlace', () => {
  test('a place not sent yet wins over what the server and the saved copy still have', () => {
    expect(openingPlace(kept(7, 10), server(1, 0), server(0, -60))).toMatchObject({ page: 7, offset: 0.25 });
    expect(openingPlace(kept(7, 10), null)).toMatchObject({ page: 7 });
  });
  test('unless another device clearly read on after it', () => {
    expect(openingPlace(kept(7, 0), server(15, 30))).toMatchObject({ page: 15 });
  });
  test('once sent, the server decides, also when it says never read', () => {
    expect(openingPlace(kept(7, 0, true), server(3, 0))).toMatchObject({ page: 3 });
    expect(openingPlace(kept(7, 0, true), null)).toBeNull();
  });
  test('without the server, a saved copy opens at the place kept here, not the one it was downloaded with', () => {
    expect(openingPlace(kept(7, 0, true), undefined, null)).toMatchObject({ page: 7 });
    expect(openingPlace(kept(7, 0, true), undefined, server(0, -60))).toMatchObject({ page: 7 });
    expect(openingPlace(kept(7, 0, true), undefined, server(12, 60))).toMatchObject({ page: 12 });
    expect(openingPlace(null, undefined, server(2, 0))).toMatchObject({ page: 2 });
  });
});

describe('withPlaces', () => {
  const ch = (id: number, progress: Progress | null = null) => ({ id, number: id, title: null, label: `Chapter ${id}`, progress });
  const series = { chapter_list: [ch(1), ch(2), ch(3)], chapters: 3, read: 0, unread: 3, last_read_at: null, next: ch(1) };

  test('a finished chapter is read at once, and the next one is up', () => {
    const s = withPlaces(series, new Map([[1, { ...kept(19, 0), completed: true }]]));
    expect(s).toMatchObject({ read: 1, unread: 2, next: { id: 2 }, last_read_at: at(0) });
  });
  test('a chapter in progress is the one to continue', () => {
    const s = withPlaces(series, new Map([[2, kept(4, 0)]]));
    expect(s.next).toMatchObject({ id: 2, progress: { page: 4, completed: false } });
  });
  test('reading a finished chapter again keeps it read', () => {
    const s = withPlaces({ ...series, chapter_list: [ch(1, server(19, -5, true)), ch(2)], read: 1 }, new Map([[1, kept(2, 0)]]));
    expect(s.read).toBe(1);
  });
  test('nothing read here: the same object, so nothing draws again', () => {
    expect(withPlaces(series, new Map([[99, kept(1, 0)]]))).toBe(series);
  });
});
