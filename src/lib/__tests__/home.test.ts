import type { SeriesCard, Update } from '../api';
import { chaptersToTidy, TIDY_AFTER_MS } from '../downloads';
import { discover, greeting, homeLine, newSeriesOf, readAgain, seriesOf, shortReads } from '../home';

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
