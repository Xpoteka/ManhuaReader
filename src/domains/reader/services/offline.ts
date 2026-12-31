/**
 * Unified offline & Commute Ring Buffer storage on Android and iOS (docs/resilient-reading-paper.md §6 & §7.2):
 *   <documents>/chapters/<chapter id>/p0, p1 ... and chapter.json
 *   <documents>/chapters/covers/<series id>
 *
 * Key upgrades:
 * - Downloads device-sized compressed variants (`compact` = 720 px lite, `balanced` = screen-sized WebP/AVIF,
 *   or `original` raw scans) — 5×–10× smaller than raw scans.
 * - Reuses pages already in `expo-image`'s disk cache (`Image.getCachePathAsync`) via local copy with
 *   zero network transfer.
 * - Uses the 1-RTT Range-resumable MRPK Chapter-Pack endpoint (`/pack`) when the server provides `pack_url`
 *   and most pages are not yet cached locally, falling back transparently to per-page `File.downloadFileAsync`.
 * - Supports instant zero-copy promotion (`promoteChapter`) from Commute Ring Buffer (`source: 'ring'`) to
 *   explicit pinned offline storage (`source: 'pinned'`).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';

import type { ChapterDetail } from '../model/types';
import type { Client } from '@/shared/api/client';
import {
  type ChapterFolder,
  hasRoomFor,
  NoSpaceError,
  type OfflineEntry,
  type OfflineIndex,
  type OfflineQualityLevel,
  orphanFolders,
  pool,
  staleEntries,
} from '../model/offline-types';
import { type Merged, movesFor } from '../model/merged';
import { pageSource, withVariant } from './pageSource';
import { downloadChapterPack, type FetchLike } from './pack';
import { createMutex, retry } from '@/shared/lib/async';
import { clientCodecs } from '@/shared/lib/connection';
import { loadRaw, save } from '@/shared/lib/store';
import { t } from '@/shared/i18n/i18n';

export const offlineSupported = true;

const INDEX_KEY = 'manhuareader.offline';
const PARALLEL_PAGES = 3;
/** A page is tried this many times (with 0.5 s, then 1 s between) before the chapter fails. */
const PAGE_ATTEMPTS = 3;
const PAGE_RETRY_MS = 500;

/** The index is read, changed and written by downloads, promotions, removals and start-up tidy: one at a time. */
const indexLock = createMutex();

const root = () => new Directory(Paths.document, 'chapters');
const chapterDir = (id: number) => new Directory(root(), String(id));
const coversDir = () => new Directory(root(), 'covers');

let coverCache: Map<number, string> | null = null;

function readCoverCache(): Map<number, string> {
  const m = new Map<number, string>();
  try {
    const dir = coversDir();
    if (dir.exists) {
      for (const entry of dir.list()) {
        if (entry instanceof File) {
          const id = Number(entry.name);
          if (Number.isInteger(id) && id > 0) m.set(id, entry.uri);
        }
      }
    }
  } catch {
    // directory unavailable
  }
  coverCache = m;
  return m;
}

/** Populates the offline-cover cache asynchronously at startup. */
export function warmOfflineCovers(): Promise<void> {
  if (coverCache !== null) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(() => {
      if (coverCache === null) readCoverCache();
      resolve();
    }, 0);
  });
}

/** For tests. */
export function resetOfflineCoverCache(): void {
  coverCache = null;
}

export function loadIndex(): Promise<OfflineIndex> {
  return loadRaw<OfflineIndex>(INDEX_KEY, {});
}

async function saveIndex(index: OfflineIndex) {
  await save(INDEX_KEY, index);
}

/** Reads, changes and writes the index under the lock. */
function updateIndex(change: (index: OfflineIndex) => void): Promise<OfflineIndex> {
  return indexLock(async () => {
    const index = await loadIndex();
    change(index);
    await saveIndex(index);
    return index;
  });
}

/** Free space on the device in bytes, or undefined when the system doesn't say. */
function freeSpace(): number | undefined {
  try {
    return Paths.availableDiskSpace;
  } catch {
    return undefined;
  }
}

/** Fails when the device has no room for `pages` more pages (NoSpaceError: the queue stops). */
export function checkSpace(pages: number, quality: OfflineQualityLevel = 'balanced'): void {
  if (!hasRoomFor(pages, freeSpace(), quality)) throw new NoSpaceError();
}

function deleteDir(dir: Directory) {
  try {
    if (dir.exists) dir.delete();
  } catch {
    // already gone
  }
}

export type DownloadOptions = {
  quality?: OfflineQualityLevel;
  source?: 'pinned' | 'ring';
  /** Saved by itself ("All unread"). */
  auto?: boolean;
  /** Screen width in points used for variant sizing (defaults to 390 phone width). */
  shownPoints?: number;
  /** Optional fetch override for MRPK Chapter Pack (tests). */
  fetchImpl?: FetchLike;
  /** Waited for before a chapter pack or each per-page download: automatic saving stands aside while the reader waits for pages (1.52.0). */
  hold?: () => Promise<void>;
};

const OFFLINE_STEPS = [480, 720, 1080, 1440];
function capWidth(pageWidth: number | null | undefined, target: number): number {
  if (!pageWidth || pageWidth <= 0) return target;
  for (const w of OFFLINE_STEPS) if (w >= pageWidth) return Math.min(w, target);
  return target;
}

/** Maps OfflineQualityLevel to server variant query string for one page (docs/resilient-reading-paper.md §6.1). */
export function offlineVariant(pageWidth: number | null | undefined, quality: OfflineQualityLevel): string {
  if (quality === 'original') return '';
  if (quality === 'compact') return `w=${capWidth(pageWidth, 720)}&lite=1`;
  return `w=${capWidth(pageWidth, 1080)}`;
}

/** Attempts to reuse a page already cached on disk by `expo-image` via local copy (zero network transfer). */
async function copyFromImageCache(cacheKey: string, dest: File): Promise<boolean> {
  try {
    if (typeof Image.getCachePathAsync !== 'function') return false;
    const cachedPath = await Image.getCachePathAsync(cacheKey);
    if (!cachedPath) return false;
    const src = new File(cachedPath.startsWith('file:') ? cachedPath : `file://${cachedPath}`);
    if (!src.exists || src.size <= 0) return false;
    if (typeof src.copy === 'function') {
      if (dest.exists) dest.delete();
      src.copy(dest);
      return dest.exists && dest.size > 0;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Promotes an already-buffered Commute Ring chapter (`source: 'ring'`) to explicit pinned offline
 * storage (`source: 'pinned'`) with zero network traffic and zero duplicate files.
 * Returns the updated entry, or null if the chapter is not currently on disk.
 */
export async function promoteChapter(chapterId: number): Promise<OfflineEntry | null> {
  let promoted: OfflineEntry | null = null;
  await updateIndex((index) => {
    const existing = index[String(chapterId)];
    if (!existing) return;
    if (existing.source !== 'pinned') {
      index[String(chapterId)] = { ...existing, source: 'pinned' };
    }
    promoted = index[String(chapterId)];
  });
  return promoted;
}

export async function downloadChapter(
  client: Client,
  chapterId: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  opts: DownloadOptions = {},
): Promise<OfflineEntry> {
  const quality: OfflineQualityLevel = opts.quality ?? 'balanced';
  const source: 'pinned' | 'ring' = opts.source ?? 'pinned';

  // Zero-copy promotion if the chapter is already staged in the Commute Ring Buffer and now being pinned
  if (source === 'pinned') {
    const existing = (await loadIndex())[String(chapterId)];
    if (existing && (await offlineChapter(chapterId))) {
      const p = await promoteChapter(chapterId);
      if (p) return p;
    }
  }

  checkSpace(0, quality); // a full device fails before asking the server
  const detail = await client.chapter(chapterId);
  if (signal?.aborted) throw new Error(t('Cancelled'));
  checkSpace(detail.pages.length, quality);
  const dir = chapterDir(chapterId);
  dir.create({ idempotent: true, intermediates: true });
  let done = 0;
  let bytes = 0;
  const local: string[] = [];
  const total = detail.pages.length;
  onProgress?.(0, total);

  try {
    // Step 1: Reuse any pages already present in expo-image's disk cache (zero network!)
    const missing: number[] = [];
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new Error(t('Cancelled'));
      const p = detail.pages[i];
      const variant = offlineVariant(p.width, quality);
      const urlPath = withVariant(p.url, variant);
      const srcObj = pageSource(client, urlPath);
      const dest = new File(dir, `p${i}`);
      if (await copyFromImageCache(srcObj.cacheKey ?? srcObj.uri, dest)) {
        local[i] = dest.uri;
        bytes += dest.size;
        onProgress?.(++done, total);
      } else {
        missing.push(i);
      }
    }

    // Step 2: Fast 1-RTT Range-resumable MRPK Chapter Pack when server supports it & most pages are missing
    let usedPack = false;
    if (detail.pack_url && missing.length > 0 && missing.length >= Math.ceil(total / 2)) {
      await opts.hold?.();
      if (signal?.aborted) throw new Error(t('Cancelled'));
      const packVariant = offlineVariant(detail.pages[0]?.width, quality);
      const packPath = withVariant(detail.pack_url, packVariant);
      const packUrl = typeof client.url === 'function' && client.token ? client.url(packPath) : client.imageUrl(packPath);
      const headers: Record<string, string> = { 'X-MR-Codecs': clientCodecs() };
      if (client.token && typeof client.url === 'function') headers.Authorization = `Bearer ${client.token}`;
      try {
        const res = await downloadChapterPack(
          packUrl,
          headers,
          (entry, data) => {
            if (signal?.aborted) throw new Error(t('Cancelled'));
            const idx = entry.pageIndex;
            if (local[idx]) return;
            const dest = new File(dir, `p${idx}`);
            dest.write(data);
            local[idx] = dest.uri;
            bytes += data.byteLength;
            onProgress?.(++done, total);
          },
          { signal, fetchImpl: opts.fetchImpl },
        );
        if (res && local.filter(Boolean).length === total) usedPack = true;
      } catch (e) {
        if (signal?.aborted) throw e;
        // Pack failed: fall back smoothly to per-page downloads for whatever pages remain
      }
    }

    // Step 3: Per-page fallback for any pages not yet written
    if (!usedPack) {
      const stillMissing = detail.pages.map((p, i) => ({ page: p, i })).filter(({ i }) => !local[i]);
      await pool(
        stillMissing,
        PARALLEL_PAGES,
        async ({ page, i }) => {
          await opts.hold?.();
          if (signal?.aborted) throw new Error(t('Cancelled'));
          const variant = offlineVariant(page.width, quality);
          const urlPath = withVariant(page.url, variant);
          const file = await retry(
            () => File.downloadFileAsync(client.imageUrl(urlPath), new File(dir, `p${i}`), { idempotent: true, signal }),
            { attempts: PAGE_ATTEMPTS, delayMs: PAGE_RETRY_MS, signal },
          );
          local[i] = file.uri;
          bytes += file.size;
          onProgress?.(++done, total);
        },
        signal,
      );
    }
  } catch (e) {
    deleteDir(dir);
    throw e;
  }

  // Offline chapters store single compressed local page files (drop remote slice URLs so reader loads local URIs directly)
  const offline: ChapterDetail = {
    ...detail,
    pages: detail.pages.map((p, i) => ({ index: p.index, width: p.width, height: p.height, url: local[i], thumbhash: p.thumbhash })),
  };
  new File(dir, 'chapter.json').write(JSON.stringify(offline));
  try {
    const covers = coversDir();
    covers.create({ idempotent: true, intermediates: true });
    const cover = new File(covers, String(detail.series_id));
    if (!cover.exists) await File.downloadFileAsync(client.imageUrl(`/api/series/${detail.series_id}/cover?size=m`), cover);
    coverCache?.set(detail.series_id, cover.uri);
  } catch {
    // no cover yet: the downloads list shows a placeholder
  }
  const entry: OfflineEntry = {
    chapterId,
    seriesId: detail.series_id,
    seriesTitle: detail.series_title,
    label: detail.label,
    number: detail.number,
    pages: detail.pages.length,
    bytes,
    at: Date.now(),
    version: detail.version,
    source,
    quality,
    ...(opts.auto ? { auto: true } : null),
  };
  await updateIndex((index) => {
    index[String(chapterId)] = entry;
  });
  return entry;
}

export function removeChapter(chapterId: number): Promise<void> {
  return indexLock(async () => {
    deleteDir(chapterDir(chapterId));
    const index = await loadIndex();
    const entry = index[String(chapterId)];
    delete index[String(chapterId)];
    if (entry && !Object.values(index).some((e) => e.seriesId === entry.seriesId)) {
      try {
        const cover = new File(coversDir(), String(entry.seriesId));
        if (cover.exists) cover.delete();
        coverCache?.delete(entry.seriesId);
      } catch {
        // ignore
      }
    }
    await saveIndex(index);
  });
}

/**
 * Saved chapters of a series an admin merged into another one go along (model/merged.ts): their folder under the
 * chapter's new number, and the series they say they are of. Returns the index when something changed.
 */
export async function adoptMerged(merged: Merged): Promise<OfflineIndex | null> {
  const { moves, drop } = movesFor(await loadIndex(), merged);
  if (!moves.length && !drop.length) return null;
  for (const id of drop) await removeChapter(id);
  await updateIndex((index) => {
    for (const m of moves) {
      const entry = index[String(m.from)];
      if (!entry) continue;
      try {
        const dir = chapterDir(m.from);
        const file = new File(dir, 'chapter.json');
        const detail = JSON.parse(file.textSync()) as ChapterDetail;
        const pages = detail.pages.map((p) => ({ ...p, url: p.url.replace(`/chapters/${m.from}/`, `/chapters/${m.to}/`) }));
        file.write(JSON.stringify({ ...detail, id: m.to, series_id: m.seriesId, series_title: m.seriesTitle, pages }));
        if (m.to !== m.from) {
          deleteDir(chapterDir(m.to)); // (left over: the index doesn't know it)
          dir.rename(String(m.to));
        }
      } catch {
        continue; // it stays readable as it was, under Saved chapters
      }
      delete index[String(m.from)];
      index[String(m.to)] = { ...entry, chapterId: m.to, seriesId: m.seriesId, seriesTitle: m.seriesTitle };
    }
  });
  return loadIndex();
}

/**
 * At start, before the queue goes on: deletes chapter folders the app was killed in the middle of (no
 * chapter.json) or the index doesn't know, and forgets index entries whose files are gone.
 */
export function cleanUpOffline(): Promise<void> {
  return indexLock(async () => {
    let folders: ChapterFolder[] = [];
    try {
      const dir = root();
      if (!dir.exists) folders = [];
      else
        folders = dir
          .list()
          .filter((e): e is Directory => e instanceof Directory)
          .map((d) => ({ name: d.name, complete: new File(d, 'chapter.json').exists }));
    } catch {
      return; // the folder can't be read: leave everything as it is
    }
    const index = await loadIndex();
    for (const id of orphanFolders(folders, index)) deleteDir(chapterDir(id));
    const stale = staleEntries(index, folders);
    if (!stale.length) return;
    for (const id of stale) delete index[String(id)];
    await saveIndex(index);
  });
}

/** The saved chapter with local page files, or null when it isn't downloaded (or the files are gone). */
export async function offlineChapter(chapterId: number): Promise<ChapterDetail | null> {
  try {
    const file = new File(chapterDir(chapterId), 'chapter.json');
    if (!file.exists) return null;
    return JSON.parse(await file.text()) as ChapterDetail;
  } catch {
    return null;
  }
}

export function offlineCover(seriesId: number): string | null {
  try {
    const cache = coverCache ?? readCoverCache();
    return cache.get(seriesId) ?? null;
  } catch {
    return null;
  }
}
