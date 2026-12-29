import { t } from '@/shared/i18n/i18n';
export type OfflineQualityLevel = 'compact' | 'balanced' | 'original';

export type OfflineEntry = {
  chapterId: number;
  seriesId: number;
  seriesTitle: string;
  label: string;
  number: number;
  pages: number;
  bytes: number;
  /** When it was downloaded (ms since 1970). */
  at: number;
  /** ManhuaScraper's file version: differs when the chapter was downloaded again there. */
  version: string;
  /** 'pinned' = explicit user offline save; 'ring' = automatic Commute Ring Buffer (auto-evicted after reading). */
  source?: 'pinned' | 'ring';
  /** Saved by itself ("All unread", 1.49.0): counts towards the limit for automatic saving, and stays like a pinned one. */
  auto?: boolean;
  /** Compression tier stored on disk. */
  quality?: OfflineQualityLevel;
};

export type OfflineIndex = Record<string, OfflineEntry>;

/** What chapters saved by themselves take (1.49.0). */
export const autoSavedBytes = (index: OfflineIndex): number =>
  Object.values(index).reduce((n, e) => (e.auto || e.source === 'ring' ? n + e.bytes : n), 0);

/** Downloaded chapters grouped by series, series A to Z, chapters in reading order. */
export function groupBySeries(index: OfflineIndex): { seriesId: number; seriesTitle: string; chapters: OfflineEntry[]; bytes: number }[] {
  const groups = new Map<number, { seriesId: number; seriesTitle: string; chapters: OfflineEntry[]; bytes: number }>();
  for (const e of Object.values(index)) {
    const g = groups.get(e.seriesId) ?? { seriesId: e.seriesId, seriesTitle: e.seriesTitle, chapters: [], bytes: 0 };
    g.chapters.push(e);
    g.bytes += e.bytes;
    groups.set(e.seriesId, g);
  }
  const out = [...groups.values()];
  for (const g of out) g.chapters.sort((a, b) => a.number - b.number);
  return out.sort((a, b) => a.seriesTitle.localeCompare(b.seriesTitle));
}

export function formatBytes(n: number): string {
  if (n < 1024) return t('{n} B', { n });
  if (n < 1024 ** 2) return t('{n} KB', { n: (n / 1024).toFixed(0) });
  if (n < 1024 ** 3) return t('{n} MB', { n: (n / 1024 ** 2).toFixed(1) });
  return t('{n} GB', { n: (n / 1024 ** 3).toFixed(2) });
}

/**
 * Runs `work` on every item, at most `limit` at a time. After the first error or an abort no new item
 * starts, and it waits for the ones already running to settle before it rejects (so the caller may
 * delete their folder). An abort rejects with "Cancelled".
 */
export async function pool<T>(items: T[], limit: number, work: (item: T, i: number) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  let failed = null as { error: unknown } | null;
  async function worker() {
    while (next < items.length && failed === null && !signal?.aborted) {
      const i = next++;
      try {
        await work(items[i], i);
      } catch (e) {
        failed ??= { error: e };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (signal?.aborted) throw new Error(t('Cancelled'));
  if (failed) throw failed.error;
}

/** Kept free on the device after a download, for the system and other apps. */
export const RESERVE_BYTES = 50 * 1024 ** 2;
/** Estimated bytes per page by compression tier (compact 720px lite ~180 KB, balanced ~380 KB, original ~1 MB). */
export const PAGE_BYTES = 1024 ** 2;
export const PAGE_BYTES_BY_QUALITY: Record<OfflineQualityLevel, number> = {
  compact: 180 * 1024,
  balanced: 380 * 1024,
  original: PAGE_BYTES,
};

/** Whether `pages` more pages fit in `available` bytes; unknown space (NaN, undefined) lets the download try. */
export function hasRoomFor(pages: number, available: number | undefined, quality: OfflineQualityLevel = 'original'): boolean {
  if (typeof available !== 'number' || !Number.isFinite(available)) return true;
  return available >= pages * PAGE_BYTES_BY_QUALITY[quality] + RESERVE_BYTES;
}

/** The device is full: the queue stops (another chapter would not fit either). */
export class NoSpaceError extends Error {
  constructor() {
    super(t('Not enough space on this device'));
    this.name = 'NoSpaceError';
  }
}

/** A folder in chapters/: its name, and whether chapter.json is in it (written last, so the chapter is whole). */
export type ChapterFolder = { name: string; complete: boolean };

const chapterIdOf = (name: string): number | null => (/^\d+$/.test(name) ? Number(name) : null);

/** Chapter folders to delete at start: a download the app was killed in (no chapter.json), or one the index forgot. */
export function orphanFolders(folders: ChapterFolder[], index: OfflineIndex): number[] {
  return folders
    .filter((f) => chapterIdOf(f.name) !== null && (!f.complete || !index[f.name]))
    .map((f) => Number(f.name))
    .sort((a, b) => a - b);
}

/** Index entries whose chapter is no longer whole on the device. */
export function staleEntries(index: OfflineIndex, folders: ChapterFolder[]): number[] {
  const whole = new Set(folders.filter((f) => f.complete).map((f) => f.name));
  return Object.keys(index)
    .filter((id) => !whole.has(id))
    .map(Number)
    .sort((a, b) => a - b);
}

/** A chapter waiting to be downloaded. */
export type QueueItem = {
  chapterId: number;
  label: string;
  seriesTitle: string;
  /** Put here by automatic saving ("All unread"), not by the reader (1.49.0). */
  auto?: boolean;
};

/** Whether a chapter queued by automatic saving may still be saved: the choice, the limit (MB, 0 = none) and Wi-Fi. */
export function mayAutoSave(prefs: { autoSave: string; autoSaveMb: number; wifiOnlySync: boolean }, index: OfflineIndex, cellular: boolean): boolean {
  if (prefs.autoSave !== 'all' || (prefs.wifiOnlySync && cellular)) return false;
  return prefs.autoSaveMb === 0 || autoSavedBytes(index) < prefs.autoSaveMb * 1024 ** 2;
}

/** The download queue as it is kept on the device, so it goes on after the app was closed. */
export type SavedQueue = { server: string; items: QueueItem[] };

export function queueToSave(queue: QueueItem[], server: string | null | undefined): SavedQueue | null {
  return queue.length && server ? { server, items: queue.map(({ chapterId, label, seriesTitle, auto }) => ({ chapterId, label, seriesTitle, ...(auto ? { auto } : null) })) } : null;
}

/** What to download again at start: the kept queue, when it is for this server, without chapters already saved. */
export function queueToResume(saved: SavedQueue | null, server: string | null | undefined, index: OfflineIndex): QueueItem[] {
  if (!saved || !server || saved.server !== server || !Array.isArray(saved.items)) return [];
  const seen = new Set<number>();
  return saved.items.filter((x) => {
    if (!x || typeof x.chapterId !== 'number' || seen.has(x.chapterId) || index[String(x.chapterId)]) return false;
    seen.add(x.chapterId);
    return true;
  });
}
