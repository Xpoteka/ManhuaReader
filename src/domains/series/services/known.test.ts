import { describe, expect, it } from 'vitest';

import type { SeriesCard } from '../model/types';
import type { BookCard } from '@/domains/books/model/types';
import { keep } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { bookFromCard, knownBook, knownSeries, noteBook, noteSeries, seriesFromCard } from './known';

const card = (id: number, title = `S${id}`) => ({ id, title, chapters: 3, tags: ['Magic'] }) as unknown as SeriesCard;
const book = (id: number) => ({ id, title: `B${id}` }) as unknown as BookCard;

describe('what the lists know of a page about to open', () => {
  it('finds the card in the library, whichever way it was loaded', () => {
    const c = {} as Client;
    expect(knownSeries(c, 2)).toBeNull();
    keep(c, 'library-adult-off', [card(1), card(2)]);
    keep(c, 'books-adult-off-true', [book(7)]);
    expect(knownSeries(c, 2)?.title).toBe('S2');
    expect(knownBook(c, 7)?.title).toBe('B7');
    expect(knownBook(c, 2)).toBeNull(); // a series and a book with the same number are not mixed up
  });

  it('falls back to the card that was tapped, for this account only', () => {
    const c = {} as Client;
    noteSeries(c, card(5));
    noteBook(c, book(5));
    expect(knownSeries(c, 5)?.title).toBe('S5');
    expect(knownBook(c, 5)?.title).toBe('B5');
    expect(knownSeries({} as Client, 5)).toBeNull();
    for (let i = 100; i < 160; i++) noteSeries(c, card(i));
    expect(knownSeries(c, 5)).toBeNull(); // only the last ones
  });

  it('makes a whole page of a card, with nothing the page would trip over', () => {
    const s = seriesFromCard(card(1));
    expect(s).toMatchObject({ title: 'S1', total_chapters: 3, chapter_list: [], tags: [], authors: [] });
    expect(bookFromCard(book(1))).toMatchObject({ title: 'B1', files: [], chapters: [], series_books: [] });
  });
});
