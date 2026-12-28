/** The series domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { BookCard } from '@/domains/books/model/types';
import type { ListStatus } from '@/domains/lists/model/types';
import type { SeriesCredit } from '@/domains/people/model/types';
import type { ChapterBrief } from '@/domains/reader/model/types';

/** A tag: AniList's (ranked, spoilers marked) or, without AniList, one of MangaUpdates' (rank null). */
export type Tag = {
  name: string;
  /** 0 to 100: how strongly it applies. Null for MangaUpdates tags. */
  rank: number | null;
  category: string | null;
  /** Hide until the reader asks to see spoilers. */
  spoiler: boolean;
  description: string | null;
};

/** A character or a staff member. `image` is an API path (load it with `client.imageUrl`), or null. */
export type Person = {
  name: string;
  native: string | null;
  /** Characters: "Main", "Supporting", "Background". Staff: "Story", "Art (chs 1-179)", "Original Story" ... */
  role: string | null;
  image: string | null;
  url: string | null;
};

export type Relation = {
  relation: string | null; // "Sequel", "Prequel", "Adaptation", "Side story" ...
  title: string | null;
  type: string | null; // "Manga", "Anime", "Novel"
  format: string | null; // "MANGA", "TV", "NOVEL" ...
  image: string | null;
  url: string | null;
  /** Set when the related series is in the library: open it in the app. */
  series_id: number | null;
};

export type ExternalLink = {
  site: string;
  url: string;
  /** "info" (AniList, MyAnimeList, MangaDex, MangaUpdates), "streaming" (official sites), "social" ... */
  type: string | null;
};

export type SeriesCard = {
  id: number;
  title: string;
  cover: string;
  /** A sharper cover (ManhuaScraper 2.2.0 and later). Null or missing: use `cover`. */
  poster?: string | null;
  type: string | null;
  status: string;
  year: string | null;
  genres: string[];
  adult: boolean;
  chapters: number;
  read: number;
  unread: number;
  last_read_at: string | null;
  latest_chapter: number | null;
  /** When the series was first found on the server (1.1.0). */
  added_at?: string;
  /** When its newest chapter arrived (1.1.0). */
  updated_at?: string | null;
  next: ChapterBrief | null;
  /** In the user's own library (ManhuaScraper 2.4.0+; missing on older servers). */
  in_library?: boolean;
  /** The reader's own status, for series in My library (1.7.0; missing on older servers). */
  my_status?: ListStatus | null;
  /** Tag names, for the Library's tag filter (1.8.0; missing on older servers and offline). */
  tags?: string[];
  /**
   * When its newest chapter came out, by the chapters' own dates: "2025-11-30" or a full time; null when no
   * chapter says (1.14.0; missing on older servers and offline).
   */
  released_at?: string | null;
  /**
   * The chapter that came out last and the chapter that arrived last, as labels ("Chapter 12"), for Home's
   * rows (1.17.0; missing on older servers and offline). Null: no chapter has a date, or there are no chapters.
   */
  released_chapter?: string | null;
  arrived_chapter?: string | null;
  /** Ids of the people and companies credited on it, for the Staff and Studios filters (1.14.0). */
  people?: number[];
};

export type ChapterItem = ChapterBrief & {
  pages: number | null;
  published_at: string | null;
  /** A side story the server set after the main story (1.47.0; missing otherwise and on older servers). */
  aside?: boolean;
};

/**
 * Rich metadata from AniList, MangaDex and MangaUpdates (looked up by the ManhuaReader server since
 * 1.0.0). Every field can be null or empty: not every series is described anywhere.
 */
export type SeriesMetadata = {
  /** Wide banner image (API path), or null. */
  banner: string | null;
  /** Main colour of the cover, "#e4a15d". */
  color: string | null;
  /** AniList average score, 0 to 100. */
  score: number | null;
  /** MangaUpdates rating out of 10. */
  rating: number | null;
  popularity: number | null;
  favourites: number | null;
  /** "2018-03-04", "2018-03" or "2018". */
  start_date: string | null;
  end_date: string | null;
  volumes: number | null;
  publishers: { name: string; type: string | null }[];
  tags: Tag[];
  characters: Person[];
  /** AniList staff, or the authors (role "Story") and artists (role "Art") without AniList. */
  staff: Person[];
  relations: Relation[];
  links: ExternalLink[];
  /** "pending": the first look-up is still running, load the series again in a minute. */
  metadata: 'ready' | 'pending' | 'off';
};

export type SeriesDetail = SeriesCard &
  Partial<SeriesMetadata> & {
    /** The reader's own rating, 1 to 100 (shown out of 10), or null. ManhuaReader 0.9.0 and later. */
    my_rating?: number | null;
    /** Everyone credited, once each, with their person pages (1.8.0). */
    credits?: SeriesCredit[];
    /** The ebooks and audiobooks of the same title (1.50.0). */
    books?: BookCard[];
    description: string | null;
    authors: string[];
    artists: string[];
    alt_titles: string[];
    url: string | null;
    total_chapters: number;
    chapter_list: ChapterItem[];
  };

/** A possible entry on MangaUpdates or AniList for a series. */
export type MatchCandidate = {
  site: 'anilist' | 'mangaupdates';
  id: number;
  title: string;
  alt_titles: string[];
  year: string | null;
  type: string | null;
  cover: string | null;
  adult: boolean;
  score: number;
  url: string;
};

export type MetaIds = { anilist: number | null; mal: number | null; mangadex: string | null; mangaupdates: number | null };

export type SeriesMatch = {
  series_id: number;
  title: string;
  folder: string | null;
  matched_by: string | null;
  manual: boolean;
  ids: MetaIds;
  adult_override: boolean | null;
  candidates: MatchCandidate[];
};

export type Unmatched = { series_id: number; title: string; candidates: MatchCandidate[]; error: string | null };
