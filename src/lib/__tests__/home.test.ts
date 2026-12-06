import type { SeriesCard } from '../api';
import { chaptersToTidy, TIDY_AFTER_MS } from '../downloads';
import { chaptersPerDay, discover, greeting, homeLine, isoWeek, readAgain, shortReads, startOfWeek, todayIndex, weekLine } from '../home';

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

describe('reading week', () => {
  const sunday = new Date(2026, 11, 6, 20, 0); // Sunday 6 December 2026, evening

  test('weeks start on Monday', () => {
    expect(startOfWeek(sunday)).toEqual(new Date(2026, 10, 30));
    expect(startOfWeek(new Date(2026, 10, 30, 0, 1))).toEqual(new Date(2026, 10, 30));
    expect(todayIndex(sunday)).toBe(6);
  });

  test('ISO week numbers', () => {
    expect(isoWeek(sunday)).toBe(49);
    expect(isoWeek(new Date(2026, 0, 1))).toBe(1);
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53);
  });

  test('chapters are counted on the day they were finished', () => {
    const at = (d: number, h = 12) => ({ completed_at: new Date(2026, 10, d, h).toISOString() });
    const per = chaptersPerDay([at(29), at(30, 1), at(30, 23), { completed_at: new Date(2026, 11, 2).toISOString() }, { completed_at: 'x' }], sunday);
    expect(per).toEqual([2, 0, 1, 0, 0, 0, 0]);
    expect(weekLine(per)).toBe('3 chapters read, on 2 days');
    expect(weekLine([1, 0, 0, 0, 0, 0, 0])).toBe('1 chapter read, on 1 day');
    expect(weekLine([0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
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
