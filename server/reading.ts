/** Reading state: progress per chapter, "where to continue", and the cards the apps show. */
import type { Db } from './db.ts';
import type { Chapter, Series } from './library.ts';

export type Progress = {
  chapter_id: number;
  series_id: number;
  page: number;
  /** How far into the page the reader is, 0 (its top) to 1 (its bottom). Null from apps older than 0.8.0. */
  offset: number | null;
  pages: number | null;
  completed: boolean;
  updated_at: string;
};

type Row = Omit<Progress, 'completed' | 'offset'> & { completed: number; completed_at?: string | null; page_offset?: number | null };

export function progressMap(db: Db, userId: number, seriesIds?: number[]): Map<number, Progress> {
  let rows: Row[];
  if (seriesIds) {
    if (!seriesIds.length) return new Map();
    rows = db.prepare(`SELECT * FROM progress WHERE user_id = ? AND series_id IN (${seriesIds.map(() => '?').join(',')})`).all(userId, ...seriesIds) as Row[];
  } else {
    rows = db.prepare('SELECT * FROM progress WHERE user_id = ?').all(userId) as Row[];
  }
  return new Map(
    rows.map((r) => {
      const { page_offset, completed_at: _, ...rest } = r;
      return [r.chapter_id, { ...rest, offset: page_offset ?? null, completed: !!r.completed }];
    }),
  );
}

/** The reader's own status for a series in My library; the same words as the list sites (trackers.ts). */
export const SHELF_STATUSES = ['reading', 'planning', 'completed', 'paused', 'dropped'] as const;
export type ShelfStatus = (typeof SHELF_STATUSES)[number];

export function isShelfStatus(v: unknown): v is ShelfStatus {
  return typeof v === 'string' && (SHELF_STATUSES as readonly string[]).includes(v);
}

/** Status per series in My library, as stored (null: never set, see `derivedStatus`). */
export function shelfStatuses(db: Db, userId: number): Map<number, ShelfStatus | null> {
  const rows = db.prepare('SELECT series_id, status FROM shelf WHERE user_id = ?').all(userId) as { series_id: number; status: string | null }[];
  return new Map(rows.map((r) => [r.series_id, isShelfStatus(r.status) ? r.status : null]));
}

/** Every chapter here read, and the series has ended with nothing missing (its last chapter is here). */
export function readToTheEnd(series: Series | undefined, progress: Map<number, Progress>): boolean {
  const ch = series?.chapter_list ?? [];
  if (!ch.length || !/^(completed|finished)$/i.test(series?.status ?? '')) return false;
  if (!ch.every((c) => progress.get(c.id)?.completed)) return false;
  const last = Math.max(...ch.map((c) => c.number));
  return !series?.latest_chapter || last >= Math.floor(series.latest_chapter);
}

/** What the status would be from reading alone: Completed, Reading once a chapter is read, else Plan to read. */
export function derivedStatus(series: Series | undefined, progress: Map<number, Progress>): ShelfStatus {
  if (readToTheEnd(series, progress)) return 'completed';
  return (series?.chapter_list ?? []).some((c) => progress.get(c.id)?.completed) ? 'reading' : 'planning';
}

/**
 * After chapters were read: Plan to read (or Paused, Dropped) becomes Reading, and a finished series read to
 * its end becomes Completed. Completed never changes by itself. Returns the new status when it changed
 * (null: not in My library, or no change).
 */
export function advanceStatus(db: Db, userId: number, series: Series): ShelfStatus | null {
  const row = db.prepare('SELECT status FROM shelf WHERE user_id = ? AND series_id = ?').get(userId, series.id) as { status: string | null } | undefined;
  if (!row) return null;
  const progress = progressMap(db, userId, [series.id]);
  const now = derivedStatus(series, progress);
  const current = isShelfStatus(row.status) ? row.status : null;
  let next: ShelfStatus = current ?? now;
  if (current !== 'completed') {
    if (now === 'completed') next = 'completed';
    else if (now === 'reading' && current !== 'reading') next = 'reading';
  }
  if (next === current) return null;
  db.prepare('UPDATE shelf SET status = ? WHERE user_id = ? AND series_id = ?').run(next, userId, series.id);
  return next;
}

/** Sets the reader's status by hand (adding the series to My library when it isn't there). */
export function setShelfStatus(db: Db, userId: number, seriesId: number, status: ShelfStatus): void {
  db.prepare(
    `INSERT INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, series_id) DO UPDATE SET status = excluded.status`,
  ).run(userId, seriesId, new Date().toISOString(), status);
}

export function shelfIds(db: Db, userId: number): Set<number> {
  return new Set((db.prepare('SELECT series_id FROM shelf WHERE user_id = ?').all(userId) as { series_id: number }[]).map((r) => r.series_id));
}

export function progressJson(p: Progress | undefined) {
  return p ? { page: p.page, offset: p.offset, pages: p.pages, completed: p.completed, updated_at: p.updated_at } : null;
}

/** Where to continue: the chapter in progress after the last one read, else the first unread. */
export function nextUp(chapters: Chapter[], progress: Map<number, Progress>): Chapter | null {
  let last = -1;
  chapters.forEach((c, i) => {
    const p = progress.get(c.id);
    if (p && (p.completed || p.page > 0)) last = i;
  });
  if (last < 0) return chapters[0] ?? null;
  if (!progress.get(chapters[last].id)!.completed) return chapters[last];
  return chapters.slice(last + 1).find((c) => !progress.get(c.id)?.completed) ?? null;
}

export function brief(c: Chapter | null | undefined, progress: Map<number, Progress>) {
  if (!c) return null;
  return { id: c.id, number: c.number, title: c.title, volume: c.volume ?? null, label: c.label, progress: progressJson(progress.get(c.id)) };
}

export function card(s: Series, progress: Map<number, Progress>, shelf: Set<number>, statuses?: Map<number, ShelfStatus | null>) {
  const chapters = s.chapter_list;
  const read = chapters.filter((c) => progress.get(c.id)?.completed).length;
  const touched = chapters
    .map((c) => progress.get(c.id)?.updated_at)
    .filter((x): x is string => !!x)
    .sort();
  return {
    id: s.id,
    title: s.title,
    cover: s.cover,
    poster: s.poster,
    type: s.type,
    status: s.status,
    year: s.year,
    genres: s.genres ?? [],
    adult: !!s.adult,
    chapters: chapters.length,
    read,
    unread: chapters.length - read,
    last_read_at: touched.length ? touched[touched.length - 1] : null,
    latest_chapter: s.latest_chapter,
    added_at: s.added_at,
    updated_at: s.updated_at,
    /** When its newest chapter came out (1.14.0); null: no chapter says. */
    released_at: s.released_at,
    /** Which chapter that was, and which arrived last: their labels, for Home's rows (1.17.0). */
    released_chapter: s.released_chapter,
    arrived_chapter: s.arrived_chapter,
    next: brief(nextUp(chapters, progress), progress),
    in_library: shelf.has(s.id),
    /** The reader's own status, in My library only (1.7.0). */
    my_status: shelf.has(s.id) ? (statuses?.get(s.id) ?? derivedStatus(s, progress)) : null,
  };
}

/**
 * Saves where a reader is in a chapter. Apps that send `offset` (0.8.0 and later) say themselves when a
 * chapter is finished (`completed`), because the top of a long last page is not its end. Older apps send
 * only the page, and reaching the last page finishes the chapter.
 */
export function saveProgress(
  db: Db,
  userId: number,
  chapterId: number,
  seriesId: number,
  page: number,
  pages: number | null,
  completed: boolean | null,
  offset: number | null = null,
): Progress {
  const old = db.prepare('SELECT * FROM progress WHERE user_id = ? AND chapter_id = ?').get(userId, chapterId) as Row | undefined;
  const p = Math.max(0, pages ? Math.min(page, pages - 1) : page);
  const off = offset === null ? null : Math.round(Math.min(Math.max(offset, 0), 1) * 10000) / 10000;
  let done = old ? !!old.completed : false;
  if (completed !== null) done = completed;
  else if (off === null && pages && p >= pages - 1) done = true;
  const now = new Date().toISOString();
  // Reading a chapter to its end counts for the reading week, once; a chapter marked unread can count again.
  const finishedNow = done && !old?.completed;
  const completedAt = done ? (finishedNow ? now : (old?.completed_at ?? null)) : null;
  db.prepare(
    `INSERT INTO progress (user_id, chapter_id, series_id, page, page_offset, pages, completed, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, chapter_id) DO UPDATE SET series_id = excluded.series_id, page = excluded.page, page_offset = excluded.page_offset,
       pages = excluded.pages, completed = excluded.completed, updated_at = excluded.updated_at, completed_at = excluded.completed_at`,
  ).run(userId, chapterId, seriesId, p, off, pages, done ? 1 : 0, now, completedAt);
  return { chapter_id: chapterId, series_id: seriesId, page: p, offset: off, pages, completed: done, updated_at: now };
}

export function markRead(db: Db, userId: number, chapters: { id: number; series_id: number; pages: number | null }[], read: boolean): number {
  const now = new Date().toISOString();
  let changed = 0;
  for (const c of chapters) {
    if (read) {
      const old = db.prepare('SELECT pages FROM progress WHERE user_id = ? AND chapter_id = ?').get(userId, c.id) as { pages: number | null } | undefined;
      const pages = old?.pages ?? c.pages;
      db.prepare(
        `INSERT INTO progress (user_id, chapter_id, series_id, page, pages, completed, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(user_id, chapter_id) DO UPDATE SET page = excluded.page, page_offset = NULL, pages = excluded.pages, completed = 1, updated_at = excluded.updated_at`,
      ).run(userId, c.id, c.series_id, Math.max(0, (pages ?? 1) - 1), pages, now);
    } else {
      db.prepare('DELETE FROM progress WHERE user_id = ? AND chapter_id = ?').run(userId, c.id);
    }
    changed++;
  }
  return changed;
}

export type Finished = { chapter_id: number; series_id: number; completed_at: string };

/** Chapters read to their end since `since` (ISO), oldest first: the reading week and the end-of-chapter tally. */
export function finishedSince(db: Db, userId: number, since: string): Finished[] {
  return db
    .prepare('SELECT chapter_id, series_id, completed_at FROM progress WHERE user_id = ? AND completed = 1 AND completed_at >= ? ORDER BY completed_at')
    .all(userId, since) as Finished[];
}

/** Two chapters finished at most this far apart belong to one sitting (1.31.0). */
export const SITTING_GAP_MS = 30 * 60_000;

/**
 * The longest sitting (1.31.0): chapters finished one after another, each within `gap` of the one before,
 * from the first finish to the last. `times` are ISO times in any order.
 */
export function longestSitting(times: readonly string[], gap = SITTING_GAP_MS): { minutes: number; chapters: number } {
  const at = times
    .map((x) => Date.parse(x))
    .filter((x) => !Number.isNaN(x))
    .sort((a, b) => a - b);
  let best = { ms: 0, chapters: 0 };
  let start = 0;
  for (let i = 0; i < at.length; i++) {
    if (i > 0 && at[i] - at[i - 1] > gap) start = i;
    const run = { ms: at[i] - at[start], chapters: i - start + 1 };
    if (run.chapters > best.chapters || (run.chapters === best.chapters && run.ms > best.ms)) best = run;
  }
  return { minutes: Math.round(best.ms / 60_000), chapters: best.chapters };
}

/**
 * A reader's totals (1.31.0), for the app's cultivation realm: chapters read (marked read counts too),
 * series read to their end (of those this reader may see), the longest sitting, and when reading began.
 */
export function readingStats(db: Db, userId: number, series: readonly Series[]) {
  const progress = progressMap(db, userId);
  const chaptersRead = [...progress.values()].filter((p) => p.completed).length;
  const finished = (db.prepare('SELECT completed_at FROM progress WHERE user_id = ? AND completed_at IS NOT NULL').all(userId) as { completed_at: string }[]).map(
    (r) => r.completed_at,
  );
  const first = db.prepare('SELECT MIN(updated_at) AS at FROM progress WHERE user_id = ?').get(userId) as { at: string | null } | undefined;
  return {
    chapters_read: chaptersRead,
    series_finished: series.filter((s) => readToTheEnd(s, progress)).length,
    longest_sitting: longestSitting(finished),
    reading_since: first?.at ?? null,
  };
}
