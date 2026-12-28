import { expect, test } from 'vitest';

import type { Person, Tag } from './types';
import {
  chapterDisplay,
  coverPath,
  formatPartialDate,
  chapterHeadings,
  chapterNear,
  groupByVolume,
  mainCastFirst,
  publishedRange,
  relationLabel,
  scoreLabel,
  spoilerCount,
  staffByName,
  visibleTags,
  volumeLabel,
} from './metadata';

const tag = (name: string, rank: number | null, spoiler = false): Tag => ({ name, rank, spoiler, category: null, description: null });
const person = (name: string, role: string | null, image: string | null = null): Person => ({ name, role, image, native: null, url: null });

test('cover falls back from poster to cover', () => {
  expect(coverPath({ id: 1, cover: '/c', poster: '/p' })).toBe('/p');
  expect(coverPath({ id: 1, cover: '/c', poster: null })).toBe('/c');
  expect(coverPath({ id: 1, cover: '/c' })).toBe('/c'); // ManhuaScraper 2.1.0
});

test('chapter names and volumes', () => {
  expect(chapterDisplay({ label: 'Chapter 1', title: 'The Weakest Hunter' })).toBe('Chapter 1, The Weakest Hunter');
  expect(chapterDisplay({ label: 'Chapter 2', title: null })).toBe('Chapter 2');
  expect(chapterDisplay({ label: 'Chapter 2', title: 'Chapter 2' })).toBe('Chapter 2');
  expect(volumeLabel({ volume: '3' })).toBe('Volume 3');
  expect(volumeLabel({ volume: null })).toBeNull();
  expect(volumeLabel({})).toBeNull();
  const groups = groupByVolume([
    { n: 1, volume: '1' },
    { n: 2, volume: '1' },
    { n: 3, volume: null },
    { n: 4, volume: '2' },
  ]);
  expect(groups.map((g) => [g.volume, g.chapters.map((c) => c.n)])).toEqual([
    ['1', [1, 2]],
    [null, [3]],
    ['2', [4]],
  ]);
  expect(groupByVolume([{ volume: undefined }, { volume: undefined }])).toHaveLength(1);
});

test('tags: spoilers hidden until asked, best ranked first', () => {
  const tags = [tag('B', 60), tag('Twist', 90, true), tag('A', 95)];
  expect(visibleTags(tags).map((t) => t.name)).toEqual(['A', 'B']);
  expect(visibleTags(tags, true).map((t) => t.name)).toEqual(['A', 'Twist', 'B']);
  expect(visibleTags(tags, true, 1).map((t) => t.name)).toEqual(['A']);
  expect(visibleTags([tag('Z', null), tag('Y', null)]).map((t) => t.name)).toEqual(['Z', 'Y']);
  expect(visibleTags(undefined)).toEqual([]);
  expect(spoilerCount(tags)).toBe(1);
});

test('cast and staff', () => {
  expect(mainCastFirst([person('S', 'Supporting'), person('B', 'Background'), person('M', 'Main')]).map((p) => p.name)).toEqual(['M', 'S', 'B']);
  expect(staffByName([person('Chugong', 'Original Story'), person('Jang', 'Art', '/img'), person('Chugong', 'Story', '/c')])).toEqual([
    { name: 'Chugong', roles: ['Original Story', 'Story'], person: person('Chugong', 'Story', '/c') },
    { name: 'Jang', roles: ['Art'], person: person('Jang', 'Art', '/img') },
  ]);
});

test('dates, scores and relations', () => {
  expect(formatPartialDate('2018-03-04')).toBe('Mar 4, 2018');
  expect(formatPartialDate('2018-03')).toBe('Mar 2018');
  expect(formatPartialDate('2018')).toBe('2018');
  expect(formatPartialDate(null)).toBeNull();
  expect(publishedRange({ start_date: '2018-03-04', end_date: '2023-05-31', status: 'completed' })).toBe('Mar 2018 – May 2023');
  expect(publishedRange({ start_date: '2018-03-04', end_date: null, status: 'ongoing' })).toBe('Since Mar 2018');
  expect(publishedRange({ start_date: null, end_date: null, status: 'ongoing' })).toBeNull();
  expect(scoreLabel({ score: 84, rating: 8.47 })).toBe('84%');
  expect(scoreLabel({ score: null, rating: 8.47 })).toBe('8.5 / 10');
  expect(scoreLabel({})).toBeNull();
  expect(relationLabel({ relation: 'Adaptation', type: 'Anime' })).toBe('Anime adaptation');
  expect(relationLabel({ relation: 'Sequel', type: 'Manga' })).toBe('Sequel');
  expect(relationLabel({ relation: null, type: null })).toBe('Related');
});

test('chapter headings: a volume once, the newest without one, and the side stories (1.47.0)', () => {
  const ch = (id: number, volume: string | null = null, aside?: boolean) => ({ id, number: id, volume, aside });
  const list = [ch(1, '1'), ch(2), ch(3, '1'), ch(4, '2'), ch(5), ch(6), ch(7, null, true), ch(8, null, true)];
  expect([...chapterHeadings(list)]).toEqual([
    [1, 'Volume 1'],
    [4, 'Volume 2'],
    [5, 'Not in a volume yet'],
    [7, 'Side stories'],
  ]);
  expect([...chapterHeadings([...list].reverse())]).toEqual([
    [8, 'Side stories'],
    [6, 'Not in a volume yet'],
    [4, 'Volume 2'],
    [3, 'Volume 1'],
  ]);
  expect(chapterHeadings([ch(1), ch(2)]).size).toBe(0);
  expect([...chapterHeadings([ch(3, null, true), ch(2), ch(1)])]).toEqual([[3, 'Side stories'], [2, 'Main story']]);
});

test('the chapter for a number typed: the same, else the last before it, the main story first', () => {
  const list = [
    { id: 1, number: 1 },
    { id: 2, number: 2.5 },
    { id: 3, number: 57 },
    { id: 4, number: 1, aside: true },
    { id: 5, number: 60.1, aside: true },
  ];
  const near = (s: string) => chapterNear(list, s)?.id ?? null;
  expect(near('57')).toBe(3);
  expect(near('1')).toBe(1);
  expect(near('2,5')).toBe(2);
  expect(near('40')).toBe(2);
  expect(near('999')).toBe(3);
  expect(near('0')).toBe(1);
  expect(near('60.1')).toBe(5);
  expect([near(''), near('abc'), near('-3')]).toEqual([null, null, null]);
});
