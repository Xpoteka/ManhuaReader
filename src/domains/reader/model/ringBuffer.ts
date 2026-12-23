/**
 * Pure planning & eviction logic for the Sliding-Window Commute Ring Buffer
 * (docs/resilient-reading-paper.md §6.2–6.3).
 *
 * Keeps the next 2–5 unread chapters across the top active "Continue Reading" series pre-staged
 * locally in compact compressed form within a strict byte ceiling (default 100 MB), and runs
 * conveyor-belt ("Read-and-Release") eviction so completed chapters behind N - 1 are deleted
 * automatically while user-pinned offline chapters remain untouched.
 */
import type { OfflineEntry, OfflineIndex, QueueItem } from './offline-types';

export type ActiveSeriesPlan = {
  seriesId: number;
  seriesTitle: string;
  /** ISO timestamp when this series was last touched (newest first). */
  lastReadAt: string | null;
  /** Ordered chapter list of the series (oldest first). */
  chapters: { id: number; number: number; label: string; completed: boolean }[];
};

export type RingPlanInput = {
  activeSeries: ActiveSeriesPlan[];
  index: OfflineIndex;
  /** Strict ceiling in bytes for `source === 'ring'` entries (0 disables the ring buffer). */
  budgetBytes: number;
  /** Maximum active series to buffer ahead (default 3). */
  maxSeries?: number;
  /** Estimated bytes per chapter for budget planning before download (default 3.2 MB compact). */
  estChapterBytes?: number;
};

export type RingPlan = {
  /** Unread upcoming chapters to stage in priority order. */
  toStage: QueueItem[];
  /** Ring-buffered chapter IDs to evict (completed behind N-1, dropped series, or over budget). */
  toEvict: number[];
};

export const DEFAULT_EST_CHAPTER_BYTES = Math.round(3.2 * 1024 * 1024);

/**
 * Computes which chapters to pre-stage and which `'ring'` chapters to evict under `budgetBytes`.
 * Never touches explicit `'pinned'` (or legacy untagged) user offline chapters!
 */
export function planRingBuffer({
  activeSeries,
  index,
  budgetBytes,
  maxSeries = 3,
  estChapterBytes = DEFAULT_EST_CHAPTER_BYTES,
}: RingPlanInput): RingPlan {
  const ringEntries = Object.values(index).filter((e) => e.source === 'ring');
  if (budgetBytes <= 0) {
    return { toStage: [], toEvict: ringEntries.map((e) => e.chapterId) };
  }

  // Sort active series by recency of reading (most recently read gets higher look-ahead depth)
  const ranked = [...activeSeries]
    .sort((a, b) => (b.lastReadAt ?? '').localeCompare(a.lastReadAt ?? ''))
    .slice(0, maxSeries);

  // Desired target set in strict priority order: (series priority, look-ahead step)
  const keepSet = new Set<number>();
  const desiredOrder: (QueueItem & { seriesId: number })[] = [];

  // Look-ahead depth per rank: #1 active gets 4 chapters ahead, #2 gets 3, #3 gets 2
  const depths = [4, 3, 2, 2, 2];

  ranked.forEach((s, rankIdx) => {
    const depth = depths[rankIdx] ?? 2;
    // Find the last completed chapter index to determine N-1 cushion and upcoming unread chapters
    let lastCompletedIdx = -1;
    s.chapters.forEach((c, idx) => {
      if (c.completed) lastCompletedIdx = idx;
    });
    // Conveyor-belt back-scroll cushion: keep at most 1 completed chapter (N - 1) if already buffered
    if (lastCompletedIdx >= 0) {
      const prev = s.chapters[lastCompletedIdx];
      if (index[String(prev.id)]?.source === 'ring') keepSet.add(prev.id);
    }
    // Next `depth` unread chapters after lastCompletedIdx
    let picked = 0;
    for (let i = lastCompletedIdx + 1; i < s.chapters.length && picked < depth; i++) {
      const ch = s.chapters[i];
      if (ch.completed) continue;
      keepSet.add(ch.id);
      desiredOrder.push({ chapterId: ch.id, seriesId: s.seriesId, label: ch.label, seriesTitle: s.seriesTitle });
      picked++;
    }
  });

  // 1. Evict all ring entries outside the active keepSet (completed <= N-2 or inactive series)
  const evict = new Set<number>();
  for (const e of ringEntries) {
    if (!keepSet.has(e.chapterId)) evict.add(e.chapterId);
  }

  // 2. Enforce strict byte ceiling on remaining ring entries (lowest priority / oldest evicted first)
  const keptRing: OfflineEntry[] = ringEntries.filter((e) => !evict.has(e.chapterId));
  let usedBytes = keptRing.reduce((sum, e) => sum + e.bytes, 0);
  const priorityOf = new Map<number, number>();
  desiredOrder.forEach((item, idx) => priorityOf.set(item.chapterId, idx));
  // Completed N-1 cushions have lowest priority under tight budget pressure
  keptRing.sort((a, b) => (priorityOf.get(b.chapterId) ?? 9999) - (priorityOf.get(a.chapterId) ?? 9999) || a.at - b.at);
  for (const e of keptRing) {
    if (usedBytes <= budgetBytes) break;
    evict.add(e.chapterId);
    usedBytes -= e.bytes;
  }

  // 3. Stage missing desired chapters until projected bytes would exceed budgetBytes
  const toStage: QueueItem[] = [];
  for (const item of desiredOrder) {
    if (index[String(item.chapterId)]) continue; // already pinned or ring-buffered
    if (usedBytes + estChapterBytes > budgetBytes) break;
    toStage.push({ chapterId: item.chapterId, label: item.label, seriesTitle: item.seriesTitle });
    usedBytes += estChapterBytes;
  }

  return { toStage, toEvict: [...evict].sort((a, b) => a - b) };
}

/**
 * Pure policy deciding whether opportunistic Commute Ring Buffer sync may run right now
 * (docs/resilient-reading-paper.md §6.3: zero cellular battery tax, respects Low Power Mode & charging).
 */
export function shouldRunOpportunisticSync(opts: {
  budgetMb: number;
  wifiOnly: boolean;
  cellular: boolean;
  online: boolean;
  lowPowerMode: boolean;
  charging: boolean;
  batteryLevel: number;
  /** True during OS background tasks (requires external power); false for foreground Wi-Fi catch-up. */
  background: boolean;
}): boolean {
  if (opts.budgetMb <= 0 || !opts.online || opts.lowPowerMode) return false;
  if (opts.wifiOnly && opts.cellular) return false;
  if (opts.background) {
    // Background pre-staging requires charging/full (or unknown battery >= 0.8)
    return opts.charging || opts.batteryLevel >= 0.85;
  }
  // Foreground Wi-Fi catch-up runs when charging or battery >= 25% (unknown -1 allowed)
  return opts.charging || opts.batteryLevel < 0 || opts.batteryLevel >= 0.25;
}
