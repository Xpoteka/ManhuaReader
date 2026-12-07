import type { BookCard, SeriesCard, Update } from '../api';
import { chaptersToTidy, TIDY_AFTER_MS } from '../downloads';
import { continueItems, discover, discoverBooks, greeting, homeLine, newSeriesOf, pairs, readAgain, releasedMix, seriesOf, shortReads } from '../home';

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

describe('rows of new chapters', () => {
  const up = (id: number, seriesId: number): Update => ({
    id,
    number: id,
    title: null,
    label: `Chapter ${id}`,
    progress: null,
    series_id: seriesId,
    series_title: `S${seriesId}`,
    cover: '',
    downloaded_at: '2026-12-06T08:00:00Z',
  });

  test('one per series, the newest first', () => {
    expect(seriesOf([up(9, 1), up(8, 2), up(7, 1)]).map((u) => u.id)).toEqual([9, 8]);
  });

  test('new on your server: newest arrivals first, then the rest, never the shelf', () => {
    const all = [card(1), card(2, { in_library: true }), card(3), card(4, { chapters: 0 })];
    expect(newSeriesOf(all, [up(5, 3), up(6, 2)]).map((s) => s.id)).toEqual([3, 1]);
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

  test('just released: newer days first, and within a day two chapters to a book', () => {
    const u = (id: number, series_id: number, when: string) => ({ id, series_id, downloaded_at: when }) as Update;
    const ups = [
      u(1, 5, '2026-12-07T09:00:00Z'),
      u(2, 5, '2026-12-07T08:00:00Z'), // the same series: only its newest counts
      u(3, 6, '2026-12-07T07:00:00Z'),
      u(4, 7, '2026-12-07T06:00:00Z'),
      u(9, 8, '2026-12-05T09:00:00Z'),
    ];
    const books = [
      book(10, { added_at: '2026-12-07T10:00:00Z' }),
      book(11, { added_at: '2026-12-07T10:00:00Z' }),
      book(12, { added_at: '2026-12-07T10:00:00Z' }),
      book(13, { kind: 'audiobook', added_at: '2026-12-06T00:00:00Z' }),
    ];
    const ids = (list: ReturnType<typeof releasedMix>) => list.map((x) => (x.kind === 'chapter' ? `c${x.u.id}` : `b${x.b.id}`));
    expect(ids(releasedMix(ups, books))).toEqual(['c1', 'c3', 'b10', 'c4', 'b11', 'b12', 'b13', 'c9']);
    expect(releasedMix(ups, books, 2)).toHaveLength(2);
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
});
