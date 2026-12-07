import type { BookCard, UpcomingBook } from '../api';
import { bookSubtitle, chapterAt, clock, fileStarts, formatLabel, locate, names, searchBooks, seriesLine, sortBooks } from '../books';
import { timeline } from '../calendar';

const book = (id: number, over: Partial<BookCard> = {}): BookCard => ({
  id,
  kind: 'ebook',
  title: `Book ${id}`,
  authors: ['Matt Dinniman'],
  narrators: [],
  series: null,
  series_index: null,
  year: null,
  genres: [],
  adult: false,
  cover: null,
  duration: null,
  pages: null,
  format: 'epub',
  added_at: `2026-12-0${id}T10:00:00Z`,
  progress: null,
  in_library: false,
  ...over,
});

test('book words', () => {
  expect(names(['A'])).toBe('A');
  expect(names(['A', 'B', 'C'])).toBe('A, B and C');
  expect(seriesLine({ series: 'Dungeon Crawler Carl', series_index: 8 })).toBe('Dungeon Crawler Carl, book 8');
  expect(formatLabel({ kind: 'audiobook', format: 'audio' })).toBe('Audiobook');
  expect(formatLabel({ kind: 'ebook', format: null })).toBe('Download only');
  expect(bookSubtitle(book(1))).toBe('Matt Dinniman');
  expect(bookSubtitle(book(1, { progress: { fraction: 0.42, completed: false, updated_at: '' } }))).toBe('42% read');
  expect(bookSubtitle(book(1, { kind: 'audiobook', duration: 7200, progress: { fraction: 0.5, completed: false, updated_at: '' } }))).toBe('1 h left');
  expect(bookSubtitle(book(1, { progress: { fraction: 1, completed: true, updated_at: '' } }))).toBe('Finished');
});

test('book sorts and search', () => {
  const list = [
    book(1, { title: 'Zebra', series: 'S', series_index: 2 }),
    book(2, { title: 'apple', authors: ['Zed'], narrators: ['Jeff Hays'] }),
    book(3, { title: 'Mango', series: 'S', series_index: 1 }),
  ];
  expect(sortBooks(list, 'title').map((b) => b.id)).toEqual([2, 3, 1]);
  expect(sortBooks(list, 'added').map((b) => b.id)).toEqual([3, 2, 1]);
  expect(sortBooks(list, 'series').map((b) => b.id)).toEqual([3, 1, 2]);
  expect(sortBooks(list, 'author').map((b) => b.id)).toEqual([3, 1, 2]);
  expect(searchBooks(list, 'jeff').map((b) => b.id)).toEqual([2]);
  expect(searchBooks(list, '').length).toBe(3);
});

test('books on the agenda', () => {
  const now = new Date(2026, 11, 6, 12);
  const up = (id: number, release_date: string, has_file = false): UpcomingBook => ({
    id,
    title: `Up ${id}`,
    author: 'A',
    series: null,
    kind: 'audiobook',
    release_date,
    overview: null,
    narrators: [],
    has_file,
    cover: null,
  });
  const out = timeline([], null, now, {
    arrived: [
      { day: '2026-12-06', items: [book(1)] },
      { day: '2026-12-03', items: [book(2), book(3)] },
    ],
    upcoming: [up(10, '2026-12-09T00:00:00Z'), up(11, '2026-12-01T00:00:00Z', true), up(12, '2026-12-02T00:00:00Z')],
  });
  expect(out.map((s) => s.key)).toEqual(['d2026-12-03', 'today', 'd2026-12-09']);
  expect(out[0].rows.map((r) => r.type)).toEqual(['book', 'book']);
  // already on the server: in what arrived; late without a file: today
  expect(out[1].rows.map((r) => r.key)).toEqual(['k2026-12-06-1', 'u12']);
  expect(out[2].rows.map((r) => r.type)).toEqual(['upcoming']);
});

test('the audiobook clock', () => {
  expect(fileStarts([60, 30, 90])).toEqual({ starts: [0, 60, 90], total: 180 });
  expect(fileStarts([60, null]).total).toBeNull();
  expect(locate([0, 60, 90], 75)).toEqual({ file: 1, offset: 15 });
  expect(locate([0, 60, 90], 0)).toEqual({ file: 0, offset: 0 });
  const chapters = [0, 60, 90].map((start, i) => ({ title: `C${i}`, start, file: i, offset: 0 }));
  expect(chapterAt(chapters, 89.9)).toBe(2);
  expect(chapterAt(chapters, 30)).toBe(0);
  expect(clock(3723)).toBe('1:02:03');
  expect(clock(123)).toBe('2:03');
  expect(clock(null)).toBe('--:--');
});
