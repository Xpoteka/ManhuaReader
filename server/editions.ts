/**
 * One title in several formats (1.50.0): the comic, the ebook and the audiobook of the same story point at each
 * other. A book belongs to a series when its title, or the name of its book series, is the comic's title or one
 * of its other titles. When both name their authors and none is shared, only a title of three words or more
 * counts: "Monster" is many things.
 */
import type { Book, Books } from './books.ts';
import type { Library, SeriesIds } from './library.ts';

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The ways a book's title is written: as it is, without "(Unabridged)" and the like, and with its subtitle. */
export function titleForms(b: Pick<Book, 'title' | 'subtitle' | 'series'>): Set<string> {
  const out = new Set([norm(b.title), norm(b.title.replace(/\s*[([][^)\]]*[)\]]\s*/g, ' '))]);
  if (b.subtitle) out.add(norm(`${b.title} ${b.subtitle}`));
  // "A Parade of Horribles: Dungeon Crawler Carl, Book 8" is "A Parade of Horribles" when what follows only places it
  const m = /^(.+?)\s*(?::|\s[-–—]\s)\s*(.+)$/.exec(b.title);
  if (m && (/\b(book|volume|vol|part|band|buch)\s*\d+\b|\ba novel\b|\bunabridged\b/i.test(m[2]) || (b.series && norm(m[2]).includes(norm(b.series)))))
    out.add(norm(m[1]));
  out.delete('');
  return out;
}

/** What a book's story may be called: its title's forms, those without "Vol. 3" at the end, and its book series. */
export function storyNames(b: Pick<Book, 'title' | 'subtitle' | 'series'>): Set<string> {
  const out = titleForms(b);
  for (const f of [...out]) {
    const bare = f.replace(/\s(?:vol|volume|book|band|buch|part)\s\d+(?:\s(?:light\s)?novel)?$/, '');
    if (bare) out.add(bare);
  }
  if (b.series) out.add(norm(b.series));
  out.delete('');
  return out;
}

/** "Isayama Hajime" and "Hajime Isayama" are one person. */
const personKey = (name: string) => norm(name).split(' ').sort().join(' ');

/** Whether a comic and a book that share this name are one title. */
export function sameStory(name: string, comicAuthors: string[], bookAuthors: string[]): boolean {
  if (!comicAuthors.length || !bookAuthors.length) return true;
  const known = new Set(comicAuthors.map(personKey));
  return bookAuthors.some((a) => known.has(personKey(a))) || name.split(' ').length >= 3;
}

export class Editions {
  private library: Library;
  private books: Books;
  private authorsOf: (seriesId: number) => string[];
  private seen: { from: SeriesIds[]; byName: Map<string, number[]>; names: Map<number, string[]> } | null = null;
  private bookNames = new WeakMap<Book, Set<string>>();

  constructor(library: Library, books: Books, authorsOf: (seriesId: number) => string[]) {
    this.library = library;
    this.books = books;
    this.authorsOf = authorsOf;
  }

  /** The comics' names; made again when the library was read again. */
  private index() {
    const from = this.library.seriesIds();
    if (this.seen?.from === from) return this.seen;
    const byName = new Map<string, number[]>();
    const names = new Map<number, string[]>();
    for (const s of from) {
      const own = [...new Set([s.title, ...s.alt_titles].map(norm))].filter(Boolean);
      names.set(s.id, own);
      for (const n of own) (byName.get(n) ?? byName.set(n, []).get(n)!).push(s.id);
    }
    return (this.seen = { from, byName, names });
  }

  private namesOf(b: Book): Set<string> {
    let n = this.bookNames.get(b);
    if (!n) this.bookNames.set(b, (n = storyNames(b)));
    return n;
  }

  /** The comics of a book, by id. */
  comicsOf(b: Book): number[] {
    const { byName } = this.index();
    const out = new Set<number>();
    for (const n of this.namesOf(b)) for (const id of byName.get(n) ?? []) if (!out.has(id) && sameStory(n, this.authorsOf(id), b.authors)) out.add(id);
    return [...out];
  }

  /** The books of a comic: ebooks before audiobooks, volumes in order. */
  booksOf(seriesId: number): Book[] {
    const names = this.index().names.get(seriesId);
    if (!names) return [];
    let authors: string[] | null = null;
    return this.books
      .all()
      .filter((b) => {
        const mine = this.namesOf(b);
        return names.some((n) => mine.has(n) && sameStory(n, (authors ??= this.authorsOf(seriesId)), b.authors));
      })
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'ebook' ? -1 : 1) || (a.series_index ?? 1e9) - (b.series_index ?? 1e9) || a.title.localeCompare(b.title));
  }
}
