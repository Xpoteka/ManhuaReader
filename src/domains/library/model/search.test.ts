import { describe, expect, it } from 'vitest';

import { applyView, DEFAULT_VIEW, type LibraryCard } from './library';
import { holdsExactly, holdsWords, searchWords, slips, slipsFor } from './search';

const card = (id: number, title: string) => ({ id, title, chapters: 1, genres: [] }) as unknown as LibraryCard;

describe('fuzzy search (1.32.0)', () => {
  const cards = [card(1, 'Solo Leveling'), card(2, 'Tower of God'), card(3, 'The Beginning After the End'), card(4, 'Omniscient Reader')];
  const ids = (q: string) => cards.filter((c) => holdsWords(c, searchWords(q))).map((c) => c.id);

  it('counts slips: a letter missing, extra, wrong, or two swapped; against the start of a word too', () => {
    expect(slips('tower', 'tower', 1)).toBe(0);
    expect(slips('towr', 'tower', 1)).toBe(1);
    expect(slips('towwer', 'tower', 1)).toBe(1);
    expect(slips('tawer', 'tower', 1)).toBe(1);
    expect(slips('towre', 'tower', 1)).toBe(1);
    expect(slips('levl', 'leveling', 1, true)).toBe(1); // still being typed
    expect(slips('levl', 'leveling', 1)).toBe(2); // all of the word
    expect(slips('xyzw', 'tower', 1)).toBe(2); // further than allowed
  });

  it('allows no slip under four letters, one up to seven, then two', () => {
    expect(slipsFor('god')).toBe(0);
    expect(slipsFor('towr')).toBe(1);
    expect(slipsFor('leveling')).toBe(2);
  });

  it('finds a title with a typo or two, but not short words a letter off', () => {
    expect(ids('solo levling')).toEqual([1]);
    expect(ids('towr of god')).toEqual([2]);
    expect(ids('begining')).toEqual([3]);
    expect(ids('omnicsient')).toEqual([4]);
    expect(ids('omniscient raeder')).toEqual([4]);
    expect(ids('levlin')).toEqual([1]); // still being typed
    expect(ids('gad')).toEqual([]); // short: as typed only
    expect(ids('begn')).toEqual([]); // four letters: a whole word only
    expect(ids('dragon')).toEqual([]);
  });

  it('puts what holds the words as typed first, keeping the sort for each part', () => {
    const list = [card(1, 'Hunter Tower'), card(2, 'Towr Story'), card(3, 'Tower Diary')];
    expect(holdsExactly(list[1], searchWords('tower'))).toBe(false);
    expect(applyView(list, DEFAULT_VIEW, 'tower').map((c) => c.id)).toEqual([1, 3, 2]);
    expect(applyView(list, { ...DEFAULT_VIEW, reverse: true }, 'tower').map((c) => c.id)).toEqual([3, 1, 2]);
  });
});
