/** The app's search (1.10.0): what a search finds in the Library, by media, best matches first. */
import type { Href } from 'expo-router';

import type { SearchResult } from './api';
import { type LibraryCard, mediaOf, type MediaKind } from './library';

export type Found = { card: LibraryCard; why: string | null };
export type SearchGroups = Record<MediaKind, Found[]>;

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** A card with its title and search text folded once, not on every key pressed (1.11.0). */
export type Indexed = { card: LibraryCard; title: string; hay: string };
const folded = new WeakMap<LibraryCard, Indexed>();

/** The cards ready to search; a card already seen keeps its folded text (cards keep their identity between loads). */
export function searchIndex(cards: LibraryCard[]): Indexed[] {
  return cards.map((card) => {
    let x = folded.get(card);
    if (!x) {
      const title = fold(card.title);
      x = { card, title, hay: card.searchText ? fold(card.searchText) : title };
      folded.set(card, x);
    }
    return x;
  });
}

/**
 * Every card whose title (books: also authors, narrators and series) holds every word of the search, plus
 * the series the server found by other titles, people and tags. Titles that start with the search come
 * first, then other title matches, then the rest; each group A to Z as the cards came.
 */
export function searchCards(cards: LibraryCard[] | Indexed[], query: string, server?: SearchResult | null): SearchGroups {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const out: SearchGroups = { comics: [], ebook: [], audiobook: [] };
  if (!words.length) return out;
  const q = words.join(' ');
  const extra = new Map<number, string>();
  const label = { title: 'Also called', tag: 'Tag:', person: 'With' } as const;
  for (const s of server?.series ?? []) if (!extra.has(s.id)) extra.set(s.id, `${label[s.field] ?? ''} ${s.text}`.trim());
  const ranked: { f: Found; rank: number }[] = [];
  const index = cards.length && 'hay' in cards[0] ? (cards as Indexed[]) : searchIndex(cards as LibraryCard[]);
  for (const { card, title, hay } of index) {
    if (words.every((w) => hay.includes(w))) {
      const rank = title.startsWith(q) ? 0 : words.every((w) => title.includes(w)) ? 1 : 2;
      ranked.push({ f: { card, why: rank === 2 && card.book ? card.book.authors.join(', ') || null : null }, rank });
    } else if (!card.book && extra.has(card.id)) {
      ranked.push({ f: { card, why: extra.get(card.id) ?? null }, rank: 3 });
    }
  }
  ranked.sort((a, b) => a.rank - b.rank);
  for (const r of ranked) out[mediaOf(r.f.card)].push(r.f);
  return out;
}

/** "Show all" of one media: the Library with everything of it that the search finds (the search as a chip there). */
export function showAllHref(q: string, media: MediaKind): Href {
  return { pathname: '/library', params: { t: String(Date.now()), q, scope: 'server', media } };
}
