/** What Discover goes by for this reader (`/api/taste`, 1.44.0), as the ManhuaReader server sends it. */
import type { BookKind } from '@/domains/books/model/types';
import type { PersonBrief } from '@/domains/people/model/types';

/** A series or book a genre comes from, and what the reader did with it. */
export type TasteSource = {
  domain: 'series' | 'book';
  id: number;
  title: string;
  /** How much it adds: 1 for the one that says the most; below 0 it takes away. */
  weight: number;
  /** Chapters read (a book: more than 0 once started). */
  read: number;
  last_at: string | null;
  /** 1 to 100. */
  rating: number | null;
  saved: boolean;
  dropped: boolean;
  /** Books only. */
  kind: BookKind | null;
  cover: string | null;
};

/** A genre or tag: `weight` against the strongest one (1); `recent`: most of it is from the last two weeks. */
export type TasteTrait = { key: string; label: string; weight: number; recent: boolean; from: TasteSource[] };

/** Somebody the reader comes back to; `person`: null for a book's author, who has no page. */
export type TastePerson = { name: string; titles: string[]; person: PersonBrief | null };

export type Taste = {
  mood: { key: string; label: string } | null;
  moods: { key: string; label: string; share: number }[];
  likes: TasteTrait[];
  against: TasteTrait[];
  people: TastePerson[];
};
