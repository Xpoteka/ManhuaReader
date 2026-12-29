/**
 * What the lists already know of a series or a book (1.46.0): its page opens on that, in its own layout, and
 * fills in once the server has answered, instead of a loading screen in between.
 */
import type { SeriesCard, SeriesDetail } from '../model/types';
import type { BookCard, BookDetail } from '@/domains/books/model/types';
import { answersOf } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';

/** Cards tapped on, by client: rows whose list is not one of the shared ones (a person's page, a search). */
const tapped = new WeakMap<Client, Map<string, SeriesCard | BookCard>>();
const MOST = 40;

function note(client: Client | null, key: string, card: SeriesCard | BookCard) {
  if (!client) return;
  let m = tapped.get(client);
  if (!m) tapped.set(client, (m = new Map()));
  m.delete(key);
  m.set(key, card);
  if (m.size > MOST) m.delete(m.keys().next().value!);
}

/** The finger is on this card: its page is about to open. */
export const noteSeries = (client: Client | null, card: SeriesCard) => note(client, `s${card.id}`, card);
export const noteBook = (client: Client | null, card: BookCard) => note(client, `b${card.id}`, card);

type Home = { series?: SeriesCard[]; cont?: SeriesCard[]; books?: BookCard[]; book_cont?: BookCard[] };

/** The newest card known for a series, or null. */
export function knownSeries(client: Client | null, id: number): SeriesCard | null {
  for (const list of answersOf<SeriesCard[]>(client, 'library-')) {
    const hit = Array.isArray(list) ? list.find((s) => s.id === id) : undefined;
    if (hit) return hit;
  }
  for (const h of answersOf<Home>(client, 'home-')) {
    const hit = [...(h.cont ?? []), ...(h.series ?? [])].find((s) => s.id === id);
    if (hit) return hit;
  }
  return (client && (tapped.get(client)?.get(`s${id}`) as SeriesCard | undefined)) ?? null;
}

export function knownBook(client: Client | null, id: number): BookCard | null {
  for (const list of answersOf<BookCard[]>(client, 'books-')) {
    const hit = Array.isArray(list) ? list.find((b) => b.id === id) : undefined;
    if (hit) return hit;
  }
  for (const h of answersOf<Home>(client, 'home-')) {
    const hit = [...(h.book_cont ?? []), ...(h.books ?? [])].find((b) => b.id === id);
    if (hit) return hit;
  }
  return (client && (tapped.get(client)?.get(`b${id}`) as BookCard | undefined)) ?? null;
}

/** A series page made of its card alone. */
export const seriesFromCard = (s: SeriesCard): SeriesDetail => ({
  ...s,
  // the page's tags are objects with ranks, the card's are names
  tags: [],
  description: null,
  authors: [],
  artists: [],
  alt_titles: [],
  url: null,
  total_chapters: s.chapters,
  chapter_list: [],
});

/** A book's page made of its card alone. */
export const bookFromCard = (b: BookCard): BookDetail => ({
  ...b,
  subtitle: null,
  description: null,
  published: null,
  publisher: null,
  language: null,
  isbn: null,
  asin: null,
  files: [],
  chapters: [],
  folder: null,
  other_formats: [],
  series_books: [],
});
