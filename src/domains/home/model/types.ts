/** The home domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */

import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';

/** One of Discover's picks (1.23.0): what, and why ("Like X", "Winter pick"). */
export type ForYouPick = { id: number; reason: string };

export type ForYouAnswer = {
  series: ForYouPick[];
  ebooks: ForYouPick[];
  audiobooks: ForYouPick[];
  /** The mood the last weeks of reading show (guessed, never asked); null: nothing clear. */
  mood: { key: string; label: string } | null;
  season: { key: string; label: string } | null;
};

/** What the apps saw, told without asking anything: a Discover pick on screen, a series' or book's page opened. */
export type DiscoverEvent = { type: 'shown' | 'open'; item: 'series' | 'book'; id: number };

/**
 * Home in one answer (1.46.0). `series` and `books` are the cards its rows choose from, A to Z: the likeliest
 * for each row, or, put together from an older server's lists, everything.
 */
export type HomeAnswer = {
  /** Series on the server, and on this reader's shelf. */
  total: number;
  on_shelf: number;
  /** Unread chapters on the shelf, and chapters that arrived there today. */
  waiting: number;
  new_today: number;
  books_kept: boolean;
  cont: SeriesCard[];
  book_cont: BookCard[];
  series: SeriesCard[];
  books: BookCard[];
  /** Null: this server picks nothing, Home does. */
  picks: ForYouAnswer | null;
  /** The artwork of the series on the Bookmark (null: it is a book); missing: ask for it. */
  banner?: { series_id: number; path: string | null } | null;
};
