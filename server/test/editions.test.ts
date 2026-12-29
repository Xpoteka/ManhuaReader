/** 1.50.0: the comic, the ebook and the audiobook of one title find each other (editions.ts). */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Book, Books } from '../books.ts';
import { Editions, sameStory, storyNames } from '../editions.ts';
import type { Library, SeriesIds } from '../library.ts';

const book = (id: number, title: string, more: Partial<Book> = {}) => ({ id, title, subtitle: null, series: null, series_index: null, authors: [], kind: 'ebook', ...more }) as unknown as Book;

test('what a story may be called', () => {
  assert.ok(storyNames(book(1, 'Solo Leveling, Vol. 3 (novel)')).has('solo leveling'));
  assert.ok(storyNames(book(1, 'The Beginning', { series: 'Overlord' })).has('overlord'));
  assert.ok(!storyNames(book(1, 'Catch 22')).has('catch'), 'a number alone is part of the title');
});

test('a short title in common is not enough when the authors differ', () => {
  assert.equal(sameStory('monster', ['Naoki Urasawa'], ['Walter Dean Myers']), false);
  assert.equal(sameStory('monster', ['Urasawa Naoki'], ['Naoki Urasawa']), true, 'either order of the names');
  assert.equal(sameStory('monster', [], ['Walter Dean Myers']), true, 'nobody says who drew it');
  assert.equal(sameStory('omniscient reader s viewpoint', ['Sing N Song'], ['singNsong']), true);
});

test('comics and books find each other, volumes in order', () => {
  const ids = [
    { id: 1, title: 'Na Honjaman Level Up', alt_titles: ['Solo Leveling'] },
    { id: 2, title: 'Monster', alt_titles: [] },
  ] as unknown as SeriesIds[];
  const list = [
    book(10, 'Solo Leveling, Vol. 2', { series: 'Solo Leveling', series_index: 2 }),
    book(11, 'Solo Leveling, Vol. 1', { series: 'Solo Leveling', series_index: 1 }),
    book(12, 'Solo Leveling, Vol. 1', { kind: 'audiobook', series_index: 1 }),
    book(13, 'Monster', { authors: ['Walter Dean Myers'] }),
  ];
  const e = new Editions({ seriesIds: () => ids } as unknown as Library, { all: () => list } as unknown as Books, (id) => (id === 2 ? ['Naoki Urasawa'] : ['Chugong']));
  assert.deepEqual(e.booksOf(1).map((b) => b.id), [11, 10, 12]);
  assert.deepEqual(e.comicsOf(list[0]), [1]);
  assert.deepEqual(e.booksOf(2), []);
  assert.deepEqual(e.comicsOf(list[3]), []);
});
