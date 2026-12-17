import { expect, test } from 'vitest';

import { chapterOfKey, keepOpenChapters } from './openChapters';

test('the chapter of a kept key is its first part', () => {
  expect(chapterOfKey('12:3')).toBe(12);
  expect(chapterOfKey('12:server:12:end')).toBe(12);
});

test('entries of chapters that left the strip go, the open ones stay', () => {
  const kept = new Map([
    ['1:0', 'a'],
    ['1:1', 'b'],
    ['2:0', 'c'],
    ['3:here:3:0', 'd'],
  ]);
  expect(keepOpenChapters(kept, new Set([2, 3]))).toBe(2);
  expect([...kept.keys()]).toEqual(['2:0', '3:here:3:0']);
});

test('the chapter can come from the value (pictures loaded ahead, by address)', () => {
  const ahead = new Map([
    ['https://x/p/1', 7],
    ['https://x/p/2', 8],
  ]);
  keepOpenChapters(ahead, new Set([8]), (_, chapterId) => chapterId);
  expect([...ahead.keys()]).toEqual(['https://x/p/2']);
});

test('nothing open: everything goes', () => {
  const kept = new Map([['4:0', 1]]);
  keepOpenChapters(kept, new Set());
  expect(kept.size).toBe(0);
});
