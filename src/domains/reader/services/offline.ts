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
import { OfflineEntry, OfflineIndex, pool } from '../model/offline-types';
import { loadRaw, save } from '@/shared/lib/store';

export const offlineSupported = true;

const INDEX_KEY = 'manhuareader.offline';
const PARALLEL_PAGES = 3;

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

export async function downloadChapter(
  client: Client,
  chapterId: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<OfflineEntry> {
  const detail = await client.chapter(chapterId);
  const dir = chapterDir(chapterId);
  dir.create({ idempotent: true, intermediates: true });
  let done = 0;
  let bytes = 0;
  const local: string[] = [];
  onProgress?.(0, detail.pages.length);
  try {
    await pool(
      detail.pages,
      PARALLEL_PAGES,
      async (page, i) => {
        const file = await File.downloadFileAsync(client.imageUrl(page.url), new File(dir, `p${i}`), { idempotent: true });
        local[i] = file.uri;
        bytes += file.size;
        onProgress?.(++done, detail.pages.length);
      },
      signal,
    );
  } catch (e) {
    try {
      dir.delete();
    } catch {
      // already gone
    }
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
  const index = await loadIndex();
  index[String(chapterId)] = entry;
  await saveIndex(index);
  return entry;
}

export async function removeChapter(chapterId: number): Promise<void> {
  try {
    const dir = chapterDir(chapterId);
    if (dir.exists) dir.delete();
  } catch {
    // already gone
  }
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
