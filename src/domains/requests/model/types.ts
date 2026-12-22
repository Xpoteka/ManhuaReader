/** The requests domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { BookKind } from '@/domains/books/model/types';

/** What ManhuaScraper says about a series: still downloading, missing chapters, the next release. */
export type ScraperSeries = {
  id: number;
  title: string;
  monitored: boolean;
  missing: number;
  queued: number;
  downloading: number;
  locked: number;
  latest_chapter: number | null;
  forecast: {
    status: string;
    next_chapter: number | null;
    next_at: string | null;
    next_kind: string | null;
    rhythm: string | null;
    overdue_days: number | null;
    last_release_at: string | null;
  } | null;
};

export type RequestStatus = 'pending' | 'approved' | 'denied' | 'available';

export type SeriesRequest = {
  id: number;
  indexer: string;
  indexer_id: string;
  title: string;
  cover: string | null;
  year: string | null;
  type: string | null;
  adult: boolean;
  status: RequestStatus;
  note: string | null;
  series_id: number | null;
  requested_by: string | null;
  mine: boolean;
  created_at: string;
  decided_at: string | null;
  /** What was asked for (1.8.0; missing on older servers: a series). */
  kind?: 'comics' | BookKind;
  /** Books: the author, and the book once it is here. */
  author?: string | null;
  book_id?: number | null;
  /** Books: Chaptarr looked and found nothing yet; it is looked for again every day (1.39.0). */
  missing?: boolean;
};

/** A series found on one of ManhuaScraper's metadata sites, to ask for. */
export type Discovered = {
  /** The site it is asked for on (mangaupdates, mangadex, pornhwadb …) and its id there. */
  indexer: string;
  indexer_id: string;
  title: string;
  alt_titles: string[];
  year: string | null;
  type: string | null;
  /** A picture on the web, or a path on this server (a site that only shows its pictures on its own pages). */
  cover: string | null;
  adult: boolean;
  url: string;
  series_id: number | null;
  request: { id: number; status: RequestStatus; mine: boolean } | null;
  /** 1.18.0: the site's name, and the other sites that have the same series. */
  source?: string;
  also?: string[];
  description?: string | null;
  latest_chapter?: number | null;
  /** ManhuaScraper has it already, but it is not readable here yet. */
  in_scraper?: boolean;
};

/** A metadata site that was searched: `ok` false when it did not answer. */
export type DiscoverSource = { key: string; name: string; ok: boolean; found: number };

/** A search for a series to ask for (1.18.0). `own`: ManhuaScraper did not answer, the server searched MangaUpdates itself. */
export type DiscoverAnswer = { results: Discovered[]; sources: DiscoverSource[]; own: boolean };
