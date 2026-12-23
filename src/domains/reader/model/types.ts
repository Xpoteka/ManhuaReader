/** The reader domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */

export type Progress = {
  page: number;
  /** How far into the page, 0 (its top) to 1 (its bottom), at the reading line. Null when saved by an app before 0.8.0. */
  offset?: number | null;
  pages: number | null;
  completed: boolean;
  updated_at: string | null;
};

export type ChapterBrief = {
  id: number;
  number: number;
  /** The chapter's real name ("The Weakest Hunter"), never just "Chapter 12". Null when no site names it. */
  title: string | null;
  /** Volume number from MangaDex ("3"). ManhuaScraper 2.2.0 and later. */
  volume?: string | null;
  label: string;
  progress: Progress | null;
};

/** One piece of a tall vertical webtoon strip: either an image tile or a collapsed solid-color gutter. */
export type PageSlice =
  | { kind: 'img'; y: number; h: number; slice: number; url: string; thumbhash?: string }
  | { kind: 'gutter'; y: number; h: number; color: string };

export type Page = {
  index: number;
  width: number | null;
  height: number | null;
  url: string;
  /** Inline ~25-byte base64 ThumbHash placeholder (computed by the server). */
  thumbhash?: string;
  /** Optional gutter-aligned vertical slices for tall webtoon pages (height > 2,200 px). */
  slices?: PageSlice[];
};

export type ChapterDetail = {
  id: number;
  series_id: number;
  series_title: string;
  /** The series' kind ("Manga", "Manhwa", "Manhua" ...), which picks how the reader starts (1.36.0; missing on older servers and chapters saved before). */
  series_type?: string | null;
  number: number;
  title: string | null;
  volume?: string | null;
  label: string;
  version: string;
  /** Optional Range-resumable binary Chapter-Pack endpoint (`MRPK` v1). */
  pack_url?: string;
  pages: Page[];
  prev: ChapterBrief | null;
  next: ChapterBrief | null;
  progress: Progress | null;
};
