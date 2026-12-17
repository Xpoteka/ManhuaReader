/**
 * The Library's search (1.15.0): which cards a search finds. Every word has to be in the title (books: also
 * authors, narrators and series), in any order, whatever the case or the accents. The list keeps the
 * Library's own sort, and the filters still apply (applyView in library.ts).
 *
 * Fuzzy (1.32.0): a word of four letters or more that isn't there as typed still finds a word of the title
 * it is a slip away from (a letter missing, extra, wrong or two swapped; two slips from eight letters on),
 * from five letters on also while that word is still being typed. Cards that hold every word as typed come first.
 */
import type { LibraryCard } from './library';

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

type Hay = { text: string; words: string[] };

/** A card's search text folded once, not on every key pressed (cards keep their identity between loads). */
const folded = new WeakMap<LibraryCard, Hay>();
function hayOf(card: LibraryCard): Hay {
  let hay = folded.get(card);
  if (hay === undefined) {
    const text = fold(card.searchText ?? card.title);
    folded.set(card, (hay = { text, words: text.split(/[^\p{L}\p{N}]+/u).filter(Boolean) }));
  }
  return hay;
}

/** The words of a search, folded; none: no search. */
export function searchWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** How many slips a search word may have: none under four letters, one up to seven, then two. */
export function slipsFor(word: string): number {
  const n = [...word].length;
  return n < 4 ? 0 : n < 8 ? 1 : 2;
}

/**
 * The fewest slips (a letter missing, extra or wrong, or two next to each other swapped) between `word` and
 * `target` (with `start`, the start of `target`), or more than `max` when it is further than that.
 */
export function slips(word: string, target: string, max: number, start = false): number {
  const a = [...word];
  const b = [...target];
  const m = a.length;
  const n = b.length;
  if (m - n > max || (!start && n - m > max)) return max + 1;
  // rows of the table: the one before the one before, the one before, this one
  let before2: number[] = [];
  let before = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(before[j] + 1, row[j - 1] + 1, before[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before2[j - 2] + 1);
      row.push(d);
      if (d < least) least = d;
    }
    if (least > max) return max + 1; // no way back under
    before2 = before;
    before = row;
  }
  // the whole word against any start of the target (it may still be being typed), or against all of it
  return start ? Math.min(...before) : before[n];
}

/** Is the word in the card, as typed or a slip or two away from one of its words? */
function holdsWord(hay: Hay, word: string): boolean {
  if (hay.text.includes(word)) return true;
  const max = slipsFor(word);
  // a short word against the start of a longer one finds too much ("sung" in "dungeon")
  const start = [...word].length >= 5;
  return max > 0 && hay.words.some((w) => slips(word, w, max, start) <= max);
}

/** Does the card hold every word (fuzzy)? */
export function holdsWords(card: LibraryCard, words: string[]): boolean {
  const hay = hayOf(card);
  return words.every((w) => holdsWord(hay, w));
}

/** Does the card hold every word exactly as typed? (Those come before the fuzzy finds.) */
export function holdsExactly(card: LibraryCard, words: string[]): boolean {
  const { text } = hayOf(card);
  return words.every((w) => text.includes(w));
}
