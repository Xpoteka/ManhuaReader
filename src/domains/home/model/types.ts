/** The home domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */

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
