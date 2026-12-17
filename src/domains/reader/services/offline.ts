/**
 * Offline chapters on Android and iOS: the pages are saved as files in the app's documents folder,
 * with the chapter details next to them, so a chapter opens without the server.
 *
 *   <documents>/chapters/<chapter id>/p0, p1 ... and chapter.json
 *   <documents>/chapters/covers/<series id>
 */
import { Directory, File, Paths } from 'expo-file-system';

import type { ChapterDetail } from '../model/types';
import type { Client } from '@/shared/api/client';
import { ChapterFolder, hasRoomFor, NoSpaceError, OfflineEntry, OfflineIndex, orphanFolders, pool, staleEntries } from '../model/offline-types';
import { createMutex, retry } from '@/shared/lib/async';
import { loadRaw, save } from '@/shared/lib/store';
import { t } from '@/shared/i18n/i18n';

export const offlineSupported = true;

const INDEX_KEY = 'manhuareader.offline';
const PARALLEL_PAGES = 3;
/** A page is tried this many times (with 0.5 s, then 1 s between) before the chapter fails. */
const PAGE_ATTEMPTS = 3;
const PAGE_RETRY_MS = 500;

/** The index is read, changed and written by downloads, removals and the start-up tidy: one at a time. */
const indexLock = createMutex();

const root = () => new Directory(Paths.document, 'chapters');
const chapterDir = (id: number) => new Directory(root(), String(id));
const coversDir = () => new Directory(root(), 'covers');

/**
 * In-memory map of series id -> local cover URI, populated once from coversDir().list() and kept in
 * step on download/remove so rendering hundreds of <Cover> tiles never triggers synchronous stat() syscalls.
 */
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
export function checkSpace(pages: number): void {
  if (!hasRoomFor(pages, freeSpace())) throw new NoSpaceError();
}

function deleteDir(dir: Directory) {
  try {
    if (dir.exists) dir.delete();
  } catch {
    // already gone
  }
}

export async function downloadChapter(
  client: Client,
  chapterId: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<OfflineEntry> {
  checkSpace(0); // a full device fails before asking the server
  const detail = await client.chapter(chapterId);
  if (signal?.aborted) throw new Error(t('Cancelled'));
  checkSpace(detail.pages.length);
  const dir = chapterDir(chapterId);
  dir.create({ idempotent: true, intermediates: true });
  let done = 0;
  let bytes = 0;
  const local: string[] = [];
  onProgress?.(0, detail.pages.length);
  try {
    // a failed page or a cancel stops new pages and waits for those on their way (pool), so the folder
    // is deleted after the last write; the signal cancels the downloads themselves
    await pool(
      detail.pages,
      PARALLEL_PAGES,
      async (page, i) => {
        const file = await retry(
          () => File.downloadFileAsync(client.imageUrl(page.url), new File(dir, `p${i}`), { idempotent: true, signal }),
          { attempts: PAGE_ATTEMPTS, delayMs: PAGE_RETRY_MS, signal },
        );
        local[i] = file.uri;
        bytes += file.size;
        onProgress?.(++done, detail.pages.length);
      },
      signal,
    );
  } catch (e) {
    deleteDir(dir);
    throw e;
  }
  const offline: ChapterDetail = { ...detail, pages: detail.pages.map((p, i) => ({ ...p, url: local[i] })) };
  new File(dir, 'chapter.json').write(JSON.stringify(offline));
  try {
    const covers = coversDir();
    covers.create({ idempotent: true, intermediates: true });
    const cover = new File(covers, String(detail.series_id));
    if (!cover.exists) await File.downloadFileAsync(client.imageUrl(`/api/series/${detail.series_id}/cover`), cover);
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
