/**
 * The Library's search (1.15.0): which cards a search finds. Every word has to be in the title (books: also
 * authors, narrators and series), in any order, whatever the case or the accents. The list keeps the
 * Library's own sort, and the filters still apply (applyView in library.ts).
 */
import type { LibraryCard } from './library';

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** A card's search text folded once, not on every key pressed (cards keep their identity between loads). */
const folded = new WeakMap<LibraryCard, string>();
function hayOf(card: LibraryCard): string {
  let hay = folded.get(card);
  if (hay === undefined) folded.set(card, (hay = fold(card.searchText ?? card.title)));
  return hay;
}

/** The words of a search, folded; none: no search. */
export function searchWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** Does the card hold every word? */
export function holdsWords(card: LibraryCard, words: string[]): boolean {
  const hay = hayOf(card);
  return words.every((w) => hay.includes(w));
}
