import type { BookCard, SeriesCard } from '../api';
import { activeFilters, applyView, cardKey, DEFAULT_VIEW, filterChoices, isAscending, mixCards, type MyState, NO_FILTERS, reverseFor } from '../library';
import { searchCards } from '../search';

const series = (id: number, title: string, over: Partial<SeriesCard> = {}): SeriesCard => ({
  id,
  title,
  cover: '',
  type: 'manhwa',
  status: 'ongoing',
  year: null,
  genres: ['Action'],
  adult: false,
  chapters: 10,
  read: 2,
  unread: 8,
  last_read_at: null,
  latest_chapter: 10,
  added_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-05T00:00:00Z',
  next: null,
  ...over,
});
const book = (id: number, title: string, over: Partial<BookCard> = {}): BookCard => ({
  id,
  kind: 'ebook',
  title,
  authors: ['Matt Dinniman'],
  narrators: [],
  series: 'Dungeon Crawler Carl',
  series_index: 1,
  year: null,
  genres: ['Fantasy'],
  adult: false,
  cover: null,
  duration: null,
  pages: null,
  format: 'epub',
  added_at: '2026-12-06T00:00:00Z',
  progress: null,
  in_library: false,
  ...over,
});

const all = mixCards(
  [series(1, 'Solo Leveling'), series(2, 'Omniscient Reader', { unread: 0, read: 10 })],
  [book(1, 'Carl'), book(2, 'Dungeon Anarchist', { kind: 'audiobook', progress: { fraction: 1, completed: true, updated_at: '2026-12-07T00:00:00Z' } })],
);

test('series and books mix A to Z, with keys of their own', () => {
  expect(all.map((c) => c.title)).toEqual(['Carl', 'Dungeon Anarchist', 'Omniscient Reader', 'Solo Leveling']);
  expect(new Set(all.map(cardKey)).size).toBe(4);
});

test('the media filter, and filters that only series have', () => {
  const only = (media: ('comics' | 'ebook' | 'audiobook')[]) => applyView(all, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, media } }).map((c) => c.title);
  expect(only(['ebook', 'audiobook'])).toEqual(['Carl', 'Dungeon Anarchist']);
  expect(only(['comics'])).toEqual(['Omniscient Reader', 'Solo Leveling']);
  expect(activeFilters({ ...NO_FILTERS, media: ['comics'], onDevice: true })).toBe(2);
  // a type is something only series have
  expect(applyView(all, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, types: ['manhwa'] } }).length).toBe(2);
  // unread: books not finished count
  expect(applyView(all, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, unread: true } }).map((c) => c.title)).toEqual(['Carl', 'Solo Leveling']);
  // My status works for books too: a finished book is Completed, one not opened and not on the shelf is Not started
  const mine = (m: MyState) => applyView(all, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, mine: [m] } }).map((c) => c.title);
  expect(mine('completed')).toEqual(['Dungeon Anarchist']);
  expect(mine('new')).toEqual(['Carl']);
  expect(mine('reading')).toEqual(['Omniscient Reader', 'Solo Leveling']);
  const choices = filterChoices(all);
  expect(choices.media).toEqual([
    ['comics', 2],
    ['ebook', 1],
    ['audiobook', 1],
  ]);
  expect(choices.types).toEqual([['manhwa', 2]]);
  expect(choices.genres.map(([g]) => g).sort()).toEqual(['Action', 'Fantasy']);
});

test('sorts work across media; ascending and descending', () => {
  const arrived = applyView(all, { ...DEFAULT_VIEW, sort: 'added' }).map((c) => c.title);
  expect(arrived.slice(0, 2)).toEqual(['Carl', 'Dungeon Anarchist']); // books came last
  // Just released: a book goes by when it was published, its year when nothing more is known
  const dated = mixCards(
    [series(1, 'Solo Leveling', { released_at: '2026-12-04' })],
    [
      book(1, 'Carl', { released_at: '2020-09-18' }),
      book(2, 'New Book', { released_at: '2026-12-06' }),
      book(3, 'Old Book', { released_at: null, year: '1965' }),
    ],
  );
  expect(applyView(dated, { ...DEFAULT_VIEW, sort: 'released' }).map((c) => c.title)).toEqual(['New Book', 'Solo Leveling', 'Carl', 'Old Book']);
  expect(isAscending({ sort: 'title', reverse: false })).toBe(true);
  expect(isAscending({ sort: 'released', reverse: false })).toBe(false);
  expect(reverseFor('title', false)).toBe(true);
  expect(reverseFor('released', true)).toBe(true);
  expect(applyView(all, { ...DEFAULT_VIEW, reverse: reverseFor('title', false) })[0].title).toBe('Solo Leveling');
});

test('the search: titles, book authors, and what the server found', () => {
  expect(searchCards(all, 'carl').ebook.map((f) => f.card.title)).toEqual(['Carl']);
  // by author: every book of theirs
  const by = searchCards(all, 'dinniman');
  expect([...by.ebook, ...by.audiobook].map((f) => [f.card.title, f.why])).toEqual([
    ['Carl', 'Matt Dinniman'],
    ['Dungeon Anarchist', 'Matt Dinniman'],
  ]);
  const found = searchCards(all, 'sung', { series: [{ id: 1, field: 'person', text: 'Chugong' }], people: [], people_total: 0, tags: [] });
  expect(found.comics.map((f) => [f.card.title, f.why])).toEqual([['Solo Leveling', 'With Chugong']]);
  expect(searchCards(all, '  ').comics).toEqual([]);
});
