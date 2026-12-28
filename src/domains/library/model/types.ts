/** The library domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { PersonBrief } from '@/domains/people/model/types';

/** One choice of the Library's Staff or Studios filter (1.14.0): a name, and the ids it stands for in `SeriesCard.people`. */
export type FilterName = { name: string; ids: number[]; native?: string };

export type FilterNames = { staff: FilterName[]; studios: FilterName[] };

/** What the Library's search finds beyond titles (1.8.0). */
export type SearchResult = {
  series: { id: number; field: 'title' | 'tag' | 'person'; text: string }[];
  people: PersonBrief[];
  people_total: number;
  tags: { name: string; count: number }[];
};

/** Which library: the user's own ("My library") or everything on the server. */
export type Scope = 'mine' | 'server';

/** What a library folder holds: manhua (series of chapters) or books and audiobooks (1.6.0). */
export type LibraryKind = 'comics' | 'books';

/** A folder on the server that ManhuaReader reads series (or books) from (1.0.0). */
export type LibraryFolder = { id: number; path: string; kind?: LibraryKind; added_at: string };

/** A folder in Settings › Library's folder browser (1.22.0); `library` when it already is one. */
export type ServerFolder = {
  name?: string;
  path: string;
  exists?: boolean;
  library?: { id: number; kind: LibraryKind } | null;
};

/** One step of the folder browser: the places to start from, or the folders inside `path`. */
export type FolderListing = {
  places: ServerFolder[];
  path: string | null;
  /** One level up, or null at a place. */
  parent: string | null;
  library?: { id: number; kind: LibraryKind } | null;
  /** Libraries inside this folder, or holding it: their series would show twice. */
  overlaps?: string[];
  folders: ServerFolder[];
  /** More folders than shown. */
  more: boolean;
};

export type LibraryStatus = {
  libraries: LibraryFolder[];
  scan: { running: boolean; started_at: string | null; finished_at: string | null; error: string | null; folders: number; changed: number };
  counts: {
    series: number;
    chapters: number;
    with_sidecar: number;
    orphan_progress: number;
    matched: number;
    unmatched: number;
    pending: number;
    ebooks?: number;
    audiobooks?: number;
  };
  books_scan?: { running: boolean; finished_at: string | null; error: string | null; books: number; changed: number };
  chaptarr?: { connected: boolean; at: string | null; matched: number; error: string | null };
  metadata: boolean;
};

/** Why two series look like one (1.50.0): the same page on a site, the same title, or one's title among the other's. */
export type DoubleReason = { kind: 'site'; site: string; id: string } | { kind: 'title' } | { kind: 'other-title'; title: string };

export type DoubleSeries = {
  id: number;
  title: string;
  cover: string;
  poster: string | null;
  type: string | null;
  year: string | number | null;
  folder: string | null;
  chapters: number;
  first: number | null;
  last: number | null;
  readers: number;
  added_at: string;
};

export type DoublesAnswer = {
  /** `keep`: the one the server would keep (the most chapters). */
  groups: { reasons: DoubleReason[]; keep: number; series: DoubleSeries[] }[];
  merged: { series_id: number; title: string; folder: string | null; into_id: number; into_title: string | null; merged_at: string }[];
};
