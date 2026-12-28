import { expect, test } from 'vitest';

import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { activeFilters, applyView, cardKey, DEFAULT_VIEW, filterChoices, isAscending, isStarted, mixCards, type LibraryFilters, type MyState, NO_FILTERS, reverseFor, savedView, viewFor } from './library';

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

test('the search: titles, book authors, and what the server found, in the order of the sort (1.15.0)', () => {
  const find = (q: string, found?: Set<number>, view = DEFAULT_VIEW) => applyView(all, view, q, undefined, found).map((c) => c.title);
  // a book is also found by its series ("Dungeon Crawler Carl")
  expect(find('carl')).toEqual(['Carl', 'Dungeon Anarchist']);
  expect(find('anarch')).toEqual(['Dungeon Anarchist']);
  // by author: every book of theirs, A to Z as the Library is sorted
  expect(find('dinniman')).toEqual(['Carl', 'Dungeon Anarchist']);
  expect(find('DINNIMAN matt')).toEqual(['Carl', 'Dungeon Anarchist']);
  // the server found series 1 by one of its people: it joins the titles that match (book 1, Carl, is another thing)
  expect(find('sung', new Set([1]))).toEqual(['Solo Leveling']);
  // together with the filters
  expect(find('dinniman', undefined, { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, media: ['audiobook'] } })).toEqual(['Dungeon Anarchist']);
  // no words: no search
  expect(find('  ').length).toBe(all.length);
});

test('Only 18+ keeps 18+ series and books, and counts as a filter', () => {
  const cards = mixCards([series(1, 'Tame'), series(2, 'Wild', { adult: true })], [book(1, 'Mild'), book(2, 'Racy', { adult: true })]);
  const view = { ...DEFAULT_VIEW, filters: { ...NO_FILTERS, adultOnly: true } };
  expect(applyView(cards, view).map((c) => c.title)).toEqual(['Racy', 'Wild']);
  expect(activeFilters(view.filters)).toBe(1);
  // while 18+ is hidden it is off, or the Library would be empty; it is back when 18+ is
  expect(viewFor(view, false).filters.adultOnly).toBe(false);
  expect(viewFor(view, true)).toBe(view);
});

test('started: opened, part read or finished, on the shelf or not', () => {
  const at = '2026-12-07T00:00:00Z';
  const cards = mixCards(
    [
      series(1, 'Untouched', { read: 0, in_library: true }),
      series(2, 'First chapter half read', { read: 0, last_read_at: at, in_library: false }),
      series(3, 'Finished', { read: 10, unread: 0, last_read_at: at, in_library: true }),
    ],
    [book(1, 'Closed book'), book(2, 'Open book', { progress: { fraction: 0.1, completed: false, updated_at: at } })],
  );
  expect(cards.filter(isStarted).map((c) => c.title)).toEqual(['Finished', 'First chapter half read', 'Open book']);
});

test('one name per genre (1.50.0): one choice for every spelling, and a filter saved under another still works', () => {
  const spelled = (id: number, genres: string[]) => series(id, `S${id}`, { genres });
  const list = [spelled(1, ['Sci-fi']), spelled(2, ['Sci-Fi', 'Science Fiction']), spelled(3, ['LitRPG']), spelled(4, ['litrpg']), spelled(5, ['LitRPG'])];
  expect(filterChoices(list).genres).toEqual([
    ['LitRPG', 3],
    ['Sci-Fi', 2],
  ]);
  const ids = (filters: Partial<LibraryFilters>) => applyView(list, savedView({ filters })).map((s) => s.id);
  expect(ids({ genres: ['Sci-fi'] })).toEqual([1, 2]);
  expect(ids({ tags: ['science fiction'] })).toEqual([1, 2]);
  expect(savedView({ filters: { genres: ['Sci-fi', 'Science Fiction'] } }).filters.genres).toEqual(['Sci-Fi']);
});
