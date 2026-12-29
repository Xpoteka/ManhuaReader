/** The calendar domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { BookCard } from '@/domains/books/model/types';
import type { ChapterBrief } from '@/domains/reader/model/types';

export type Update = ChapterBrief & {
  series_id: number;
  series_title: string;
  cover: string;
  poster?: string | null;
  downloaded_at: string | null;
  in_library?: boolean;
};

/** The chapters of one series that arrived on one day (the agenda's past). */
export type ReleaseGroup = {
  series_id: number;
  series_title: string;
  cover: string;
  poster?: string | null;
  adult: boolean;
  in_library: boolean;
  /** When the last of them arrived. */
  at: string;
  count: number;
  first: ChapterBrief;
  last: ChapterBrief;
  unread: number;
};

export type ReleaseDay = { day: string; items: ReleaseGroup[] };

/** `before` is the cursor for the page before this one, null when this is the first day there is. */
export type ReleasePage = { days: ReleaseDay[]; more: boolean; before: string | null };

export type ArrivedDay = { day: string; items: BookCard[] };

export type CalendarEntry = {
  title: string;
  /** released (came out), known (a date the site gave), estimate (from the series' rhythm), late (owed). */
  kind: 'released' | 'known' | 'estimate' | 'late' | string;
  at: string;
  status: string;
  numbers?: number[];
  confidence?: 'high' | 'medium' | 'low' | string;
  due?: boolean;
  overdue_days?: number | null;
  downloaded?: number;
  series_id: number | null;
  scraper_series_id: number;
  cover: string | null;
};

export type WatchItem = {
  title: string;
  status: 'delayed' | 'hiatus' | string;
  series_id: number | null;
  scraper_series_id: number;
  cover: string | null;
  overdue_days?: number | null;
  last_release_at?: string | null;
  next_chapter?: number | null;
};

export type ReleaseCalendar = {
  connected: boolean;
  start?: string;
  end?: string;
  now?: string;
  entries: CalendarEntry[];
  /** Series that are late (delayed) or on a break (hiatus). */
  watch: WatchItem[];
  /** More is due after `until`, not sent yet (1.46.0). */
  more?: boolean;
};
