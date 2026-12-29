/** The books domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { RequestStatus } from '@/domains/requests/model/types';
import type { SeriesCard } from '@/domains/series/model/types';

// ---------------------------------------------------------------- books and audiobooks (1.6.0)

export type BookKind = 'ebook' | 'audiobook';

/** Where the reader is in a book: `position` is the app's own (EPUB location, PDF page, audio time). */
export type BookProgress = { position?: BookPosition | null; fraction: number; completed: boolean; updated_at: string };

export type BookPosition = { cfi?: string; page?: number; time?: number; chapter?: string };

export type BookCard = {
  id: number;
  kind: BookKind;
  title: string;
  authors: string[];
  narrators: string[];
  series: string | null;
  series_index: number | null;
  year: string | null;
  genres: string[];
  adult: boolean;
  /** Null: no cover anywhere (the app draws one). */
  cover: string | null;
  /** Seconds (audiobooks). */
  duration: number | null;
  /** Pages (PDFs). */
  pages: number | null;
  /** What the app opens: epub, pdf, audio; null: download only. */
  format: string | null;
  added_at: string;
  /** When the book came out, as exactly as known: "2019-05-07", else its year (1.14.0; missing on older servers). */
  released_at?: string | null;
  progress: BookProgress | null;
  in_library: boolean;
};

export type BookFileInfo = { index: number; name: string; format: string; size: number; duration: number | null };

export type AudioChapter = { title: string; start: number; file: number; offset: number };

export type BookDetail = BookCard & {
  subtitle: string | null;
  description: string | null;
  published: string | null;
  publisher: string | null;
  language: string | null;
  isbn: string | null;
  asin: string | null;
  files: BookFileInfo[];
  chapters: AudioChapter[];
  /** The book's folder in its library (admins only). */
  folder: string | null;
  /** The same book in the other form (its audiobook, its ebook). */
  other_formats: BookCard[];
  /** The comic of the same title (1.50.0). */
  comics?: SeriesCard[];
  /** The other books of its series here, in order. */
  series_books: BookCard[];
};

/** A line of an audiobook's text and the second it is read at (an estimate: nothing listens to the audio). */
export type TextLine = { start: number; text: string; heading?: true };

/** A chapter of the text, from `start` to `end` on the audiobook's clock. */
export type TextSection = { title: string | null; start: number; end: number; lines: TextLine[] };

/** An audiobook's text to read along (1.16.0), from the same book's EPUB in the library (`ebook` null: there is none). */
export type BookText = { ebook: { id: number; title: string } | null; sections: TextSection[] };

/** A book Chaptarr expects (Calendar). */
export type UpcomingBook = {
  id: number;
  title: string;
  author: string | null;
  series: string | null;
  kind: BookKind;
  release_date: string;
  overview: string | null;
  narrators: string[];
  has_file: boolean;
  cover: string | null;
  /** Of an author or series in the reader's library (a server before 1.50.0 doesn't say). */
  mine?: boolean;
};

/** A book or audiobook Chaptarr's lookup found, to ask for (1.10.0). */
export type DiscoveredBook = {
  indexer: 'chaptarr-ebook' | 'chaptarr-audiobook';
  indexer_id: string;
  kind: BookKind;
  title: string;
  author: string | null;
  foreign_author_id: string | null;
  year: string | null;
  type: string;
  cover: string | null;
  overview: string | null;
  adult: boolean;
  /** Already here. */
  book_id: number | null;
  request: { id: number; status: RequestStatus; mine: boolean; missing?: boolean } | null;
  /** Several books in one (a box set, "A / B"): Chaptarr rarely finds one under that title (1.39.0). */
  bundle?: boolean;
};
