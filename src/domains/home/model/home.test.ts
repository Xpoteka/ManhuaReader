import { describe, expect, test } from 'vitest';

import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { chaptersToTidy, TIDY_AFTER_MS } from '@/domains/reader/hooks/downloads';
import {
  arrivedLine,
  continueItems,
  discover,
  discoverBooks,
  discoveryRows,
  forYouNote,
  fromPicks,
  greeting,
  homeLine,
  justReleased,
  moreList,
  newOnServer,
  nextVolumes,
  pairs,
  readAgain,
  releasedLine,
  shortReads,
  whenLine,
} from './home';
import { cardKey, mixCards } from '@/domains/library/model/library';

const card = (id: number, over: Partial<SeriesCard> = {}): SeriesCard => ({
  id,
  title: `S${id}`,
  cover: '',
  type: null,
  status: 'Ongoing',
  year: null,
  genres: [],
  adult: false,
  chapters: 20,
  read: 0,
  unread: 20,
  last_read_at: null,
  latest_chapter: null,
  next: null,
  ...over,
});

describe('home picks', () => {
  test('greeting by time of day', () => {
    expect(greeting(new Date(2026, 0, 1, 8))).toBe('Good morning');
    expect(greeting(new Date(2026, 0, 1, 14))).toBe('Good afternoon');
    expect(greeting(new Date(2026, 0, 1, 21))).toBe('Good evening');
    expect(greeting(new Date(2026, 0, 1, 2))).toBe('Good evening');
  });

  test('discover favours the genres on the shelf and leaves out the shelf', () => {
    const shelf = [card(1, { genres: ['Action', 'Fantasy'] }), card(2, { genres: ['Fantasy'] })];
    const server = [
      card(1, { genres: ['Fantasy'], in_library: true }),
      card(3, { genres: ['Romance'] }),
      card(4, { genres: ['Fantasy'] }),
      card(5, { genres: ['Action'] }),
      card(6, { genres: ['Fantasy'], chapters: 0 }),
    ];
    expect(discover(server, shelf).map((s) => s.id)).toEqual([4, 5, 3]);
  });

  test('short reads, read again, the line under the greeting', () => {
    const server = [card(1, { chapters: 12 }), card(2, { chapters: 3 }), card(3, { chapters: 9, read: 1 }), card(4, { chapters: 2 })];
    expect(shortReads(server).map((s) => s.id)).toEqual([4, 2]);
    const shelf = [
      card(1, { unread: 0, last_read_at: '2026-12-01T00:00:00Z' }),
      card(2, { unread: 3 }),
      card(3, { unread: 0, last_read_at: '2026-12-05T00:00:00Z' }),
    ];
    expect(readAgain(shelf).map((s) => s.id)).toEqual([3, 1]);
    expect(homeLine(2, 14)).toBe('2 new chapters today, 14 waiting on your shelf');
    expect(homeLine(0, 1)).toBe('1 waiting on your shelf');
    expect(homeLine(0, 0)).toBe('Everything on your shelf is read');
  });

  test('tidy up takes chapters finished a week ago', () => {
    const index = { '1': {}, '2': {}, '3': {} } as never;
    const now = 10 * TIDY_AFTER_MS;
    expect(chaptersToTidy(index, { '1': now - TIDY_AFTER_MS, '2': now - 1000, '9': 0 }, now)).toEqual([1]);
  });
});

const book = (id: number, over: Partial<BookCard> = {}): BookCard => ({
  id,
  kind: 'ebook',
  title: `B${id}`,
  authors: [],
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
  added_at: '2026-12-01T00:00:00Z',
  progress: null,
  in_library: false,
  ...over,
});
const at = (updated_at: string, fraction = 0.3, completed = false) => ({ fraction, completed, updated_at });

describe('home rows (1.8.0)', () => {
  test('continue mixes series and books, last touched first, and leaves out finished books', () => {
    const series = [card(1, { last_read_at: '2026-12-07T10:00:00Z' }), card(2, { last_read_at: '2026-12-05T10:00:00Z' })];
    const books = [
      book(10, { progress: at('2026-12-06T10:00:00Z') }),
      book(11, { kind: 'audiobook', progress: at('2026-12-07T12:00:00Z') }),
      book(12, { progress: at('2026-12-07T13:00:00Z', 1, true) }),
    ];
    expect(continueItems(series, books).map((x) => (x.kind === 'series' ? `s${x.s.id}` : `b${x.b.id}`))).toEqual(['b11', 's1', 'b10', 's2']);
  });

  test('pairs makes columns of two', () => {
    expect(pairs([1, 2, 3, 4, 5])).toEqual([[1, 2], [3, 4], [5]]);
    expect(pairs([])).toEqual([]);
  });

  const NOW = Date.parse('2026-12-09T12:00:00Z');

  test('just released goes by the day it came out, not by when it arrived; what has no date is left out', () => {
    const series = [
      // an old series downloaded just now: first to arrive, last to have come out
      card(1, { title: 'Alpha', released_at: '2019-03-04', updated_at: '2026-12-08T10:00:00Z' }),
      card(2, { title: 'Beta', released_at: '2026-12-08', updated_at: '2026-12-08T09:00:00Z' }),
      card(3, { title: 'Gamma', released_at: null, updated_at: '2026-12-08T11:00:00Z' }),
      card(4, { title: 'Delta', released_at: '2026-12-08', updated_at: '2026-12-08T09:30:00Z' }), // the same day: what arrived last first
      card(5, { title: 'Empty', released_at: '2026-12-09', chapters: 0 }),
    ];
    const books = [
      book(10, { released_at: '2026-12-07', added_at: '2026-12-01T00:00:00Z' }),
      book(11, { released_at: null, year: '2020' }),
      book(12, { released_at: null }),
    ];
    const ids = justReleased(mixCards(series, books), 40, NOW).map(cardKey);
    // (only the last three months: neither the book of 2020 nor the series of 2019)
    expect(ids).toEqual(['s4', 's2', 'b10']);
    expect(justReleased(mixCards(series, books), 2, NOW)).toHaveLength(2);
    // a server from before 1.14.0 has no release dates: there it is when the newest chapter arrived
    const old = series.map(({ released_at: _r, ...s }) => s);
    expect(justReleased(old, 40, NOW).map(cardKey)).toEqual(['s3', 's1', 's4', 's2']);
  });

  test('new on the server: newer days first, and within a day two series to a book', () => {
    const series = [
      card(5, { updated_at: '2026-12-07T09:00:00Z' }),
      card(6, { updated_at: '2026-12-07T07:00:00Z' }),
      card(7, { updated_at: '2026-12-07T06:00:00Z' }),
      card(8, { updated_at: '2026-12-05T09:00:00Z' }),
      card(9, { chapters: 0, updated_at: null, added_at: '2026-12-07T12:00:00Z' }), // found, nothing downloaded yet
    ];
    const books = [
      book(10, { title: 'B', added_at: '2026-12-07T10:00:00Z' }),
      book(11, { title: 'C', added_at: '2026-12-07T10:00:00Z' }),
      book(12, { title: 'D', added_at: '2026-12-07T10:00:00Z' }),
      book(13, { kind: 'audiobook', added_at: '2026-12-06T00:00:00Z' }),
    ];
    // a new chapter of an old title is not a new title
    const old = card(4, { added_at: '2026-01-01T00:00:00Z', updated_at: '2026-12-08T09:00:00Z' });
    const cards = mixCards([...series, old], books);
    expect(newOnServer(cards).map(cardKey)).toEqual(['s5', 's6', 'b10', 's7', 'b11', 'b12', 'b13', 's8', 's4']);
    expect(newOnServer(cards, 2)).toHaveLength(2);
  });

  test('the line under a cover says which chapter and when', () => {
    const now = new Date(2026, 11, 9, 15);
    expect(whenLine('2026-12-09', now)).toBe('today');
    // a day without a time is that day in any time zone (not the evening before, west of Greenwich)
    expect(whenLine('2026-12-08', now)).toBe('yesterday');
    expect(whenLine(new Date(2026, 11, 9, 1).toISOString(), now)).toBe('today');
    expect(whenLine('2026-12-05', now)).toBe('Saturday');
    expect(whenLine('2025-11-04', now)).toBe('Nov 2025');
    expect(whenLine('2019', now)).toBe('2019');
    expect(whenLine(null, now)).toBe('');
    const s = card(1, {
      released_at: '2026-12-08',
      released_chapter: 'Chapter 12',
      updated_at: new Date(2026, 11, 9, 9).toISOString(),
      arrived_chapter: 'Chapter 14',
    });
    expect(releasedLine(s, now)).toBe('Chapter 12, yesterday');
    expect(arrivedLine(s, now)).toBe('20 chapters, today');
    // an older server doesn't say which chapter
    expect(releasedLine(card(2, { released_at: '2026-12-08' }), now)).toBe('yesterday');
    const [b] = mixCards([], [book(3, { kind: 'audiobook', released_at: null, year: '2019', added_at: new Date(2026, 11, 8, 9).toISOString() })]);
    expect(releasedLine(b, now)).toBe('Audiobook, 2019');
    expect(arrivedLine(b, now)).toBe('Audiobook, yesterday');
  });

  test('a title is in one of the discovery rows only, whatever its format', () => {
    const series = [
      card(1, { title: 'Alpha', released_at: '2026-12-08', added_at: '2026-12-08T10:00:00Z', chapters: 3 }),
      card(2, { title: 'Beta', released_at: '2019-01-01', added_at: '2026-12-07T10:00:00Z', chapters: 4 }),
      card(3, { title: 'Gamma', released_at: null, added_at: '2026-01-01T10:00:00Z', chapters: 5 }),
    ];
    const books = [book(10, { title: 'ALPHA!', released_at: null }), book(11, { title: 'Delta', released_at: null }), book(12, { kind: 'audiobook', title: 'Delta', released_at: null })];
    const rows = discoveryRows(series, books, null, NOW);
    expect(rows.released.map(cardKey)).toEqual(['s1']);
    expect(rows.arrived.map(cardKey)).toEqual(['s2', 'b11', 's3']);
    expect([rows.discover, rows.ebooks, rows.audiobooks, rows.short]).toEqual([[], [], [], []]);
    // the row keeps its length: what is left out makes room for the next
    const many = Array.from({ length: 50 }, (_x, i) => card(i + 1, { title: `T${i}`, released_at: '2026-12-08', added_at: `2026-11-${10 + (i % 20)}T00:00:00Z` }));
    const full = discoveryRows(many, [], null, NOW);
    expect([full.released.length, full.arrived.length, full.discover.length]).toEqual([13, 13, 20]);
    expect(new Set([...full.released, ...full.arrived, ...full.discover.map((x) => x.item)].map((c) => c.id)).size).toBe(46);
  });

  test('of a book series only the next volume: never book 2 or 4 before book 1', () => {
    const done = at('2026-12-07T00:00:00Z', 1, true);
    const next = (list: BookCard[]) => list.filter(nextVolumes(list)).map((b) => b.id);
    const vol = (id: number, series_index: number | null, over: Partial<BookCard> = {}) => book(id, { series: 'Carl', series_index, ...over });
    expect(next([vol(1, 1), vol(2, 2), vol(4, 4), vol(5, 0.5), book(9)])).toEqual([1, 9]);
    expect(next([vol(2, 2), vol(4, 4)])).toEqual([]);
    expect(next([vol(1, 1, { progress: done }), vol(2, 2), vol(3, 3), vol(12, 2, { kind: 'audiobook' })])).toEqual([2, 12]);
    expect(next([vol(1, 1, { progress: done }), vol(3, 3)])).toEqual([]);
    expect(next([vol(1, null, { title: 'Carl, Vol. 1' }), vol(2, null, { title: 'Carl, Vol. 2' })])).toEqual([1]);
    // kept as an ebook: its audiobook is not a suggestion, and neither is the volume after it
    expect(discoverBooks([vol(1, 1, { in_library: true }), vol(2, 2), vol(11, 1, { kind: 'audiobook' })], 'audiobook')).toEqual([]);
  });

  test("see more: each row in full, in the row's own order", () => {
    const series = [
      card(1, {
        in_library: true,
        genres: ['Action'],
        released_at: '2026-12-01',
        updated_at: '2026-12-08T10:00:00Z',
        unread: 0,
        last_read_at: '2026-12-02T00:00:00Z',
      }),
      card(2, { genres: ['Action'], released_at: '2026-12-08', updated_at: '2026-12-02T10:00:00Z', chapters: 3 }),
      card(3, { genres: ['Romance'], released_at: '2026-12-05', updated_at: '2026-12-05T10:00:00Z' }),
    ];
    const books = [
      book(10, { released_at: '2026-12-06', added_at: '2026-12-01T00:00:00Z' }),
      book(11, { kind: 'audiobook', released_at: '2020-01-01', added_at: '2026-12-09T00:00:00Z' }),
      book(12, { in_library: true, released_at: null }),
    ];
    const ids = (kind: Parameters<typeof moreList>[0]) => moreList(kind, series, books, null, NOW).map(cardKey);
    expect(ids('just-released')).toEqual(['s2', 'b10', 's3', 's1']);
    expect(ids('new-on-server')).toEqual(['b11', 's1', 's3', 's2', 'b10', 'b12']);
    expect(ids('discover')).toEqual(['s2', 's3']);
    expect(ids('discover-books')).toEqual(['b10']);
    expect(ids('discover-audiobooks')).toEqual(['b11']);
    expect(ids('short-reads')).toEqual(['s2']);
    expect(ids('read-again')).toEqual(['s1']);
  });

  test('discover books: one kind, not kept or started, same series then author then genres', () => {
    const all = [
      book(1, { series: 'Carl', authors: ['Matt'], genres: ['LitRPG'], progress: at('2026-12-07T00:00:00Z') }),
      book(2, { kind: 'audiobook', series: 'Carl', authors: ['Matt'] }),
      book(3, { kind: 'audiobook', authors: ['Matt'] }),
      book(4, { kind: 'audiobook', genres: ['litrpg'] }),
      book(5, { kind: 'audiobook', added_at: '2026-12-02T00:00:00Z' }),
      book(6, { kind: 'audiobook' }),
      book(7, { kind: 'audiobook', in_library: true }),
      book(8, { series: 'Carl' }),
    ];
    expect(discoverBooks(all, 'audiobook').map((b) => b.id)).toEqual([2, 3, 4, 5, 6]);
    expect(discoverBooks(all, 'ebook').map((b) => b.id)).toEqual([8]);
  });

  test('for you: the server picks in its order with why; missing cards left out; the pages follow them', () => {
    const series = [card(1), card(2), card(3)];
    const books = [book(11, { kind: 'audiobook' }), book(12)];
    const answer = {
      series: [
        { id: 3, reason: 'Winter pick' },
        { id: 9, reason: 'gone' },
        { id: 1, reason: 'Like Two' },
      ],
      ebooks: [{ id: 12, reason: 'Next in Carl' }],
      audiobooks: [{ id: 11, reason: '' }],
      mood: null,
      season: { key: 'winter', label: 'Winter pick' },
    };
    expect(fromPicks(answer.series, series).map((x) => [x.item.id, x.reason])).toEqual([
      [3, 'Winter pick'],
      [1, 'Like Two'],
    ]);
    expect(moreList('discover', series, books, answer).map(cardKey)).toEqual(['s3', 's1']);
    expect(moreList('discover-books', series, books, answer).map(cardKey)).toEqual(['b12']);
    expect(moreList('discover-audiobooks', series, books, answer).map(cardKey)).toEqual(['b11']);
    expect(forYouNote(null, 'Old line')).toBe('Old line');
    expect(forYouNote(answer, 'Old line')).toBe('Picked for you from what you read');
    expect(forYouNote({ ...answer, mood: { key: 'epic', label: 'Epic' } }, 'x')).toBe('Picked for you, leaning epic like your last reads');
  });
});
