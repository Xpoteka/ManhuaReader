/**
 * What the app keeps of the pictures it loads, on Android and iOS (1.25.0).
 *
 * The apps keep covers and pages on the phone so they show at once the next time. Before 1.25.0 that
 * had no end on iPhones (the picture library's cache there has no size limit, only an age of a week), and
 * every page of every chapter read stayed: a week of reading was gigabytes. Now:
 *
 * - The kept pictures have a ceiling (LIMIT_MB): past it the oldest go first, so covers stay quick and
 *   the space stays small. (Android's picture library has its own ceiling of 250 MB.)
 * - Pages of chapters read online are kept only for the last few chapters (KEEP_CHAPTERS), so going back
 *   a chapter is still instant; older ones are taken off the phone when a chapter is closed. Chapters
 *   saved for reading offline are files of their own (offline.ts) and are never touched here.
 * - Settings > On this device shows what is kept and clears it.
 */
import { File, Paths } from 'expo-file-system';
import { getInfoAsync } from 'expo-file-system/legacy';
import { Image } from 'expo-image';

import { loadRaw, save } from '@/shared/lib/store';

/** At most this much of the phone for pictures kept for speed. */
export const LIMIT_MB = 200;
/** At most this much RAM for decoded covers/thumbnails in expo-image's memory cache (iOS SDImageCache defaults to unlimited). */
export const MEMORY_LIMIT_MB = 64;
export const MEMORY_LIMIT_COUNT = 200;
/** Pages of this many chapters read online stay on the phone. */
const KEEP_CHAPTERS = 3;
const KEY = 'manhuareader.readPages';

/** Chapters read online, the latest first, with the keys of the pages loaded. `ahead`: fetched before it was opened, and not opened yet (1.46.0). */
type Read = { id: number; keys: string[]; ahead?: boolean }[];

let read: Read | null = null;
let loading: Promise<Read> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function list(): Promise<Read> {
  if (read) return Promise.resolve(read);
  loading ??= loadRaw<Read>(KEY, []).then((r) => (read = Array.isArray(r) ? r : []));
  return loading;
}

function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (read) void save(KEY, read);
  }, 2_000);
}

/** Raised when what was kept before can't be trusted (1: 1.25.0 unbounded cache; 2: 1.52.1 pre-1.52 poisoned slice cache): first start empties it once. */
const VERSION = 2;
const VERSION_KEY = 'manhuareader.pictureCacheVersion';

let started = false;
/**
 * Sets the ceiling (once, when the app starts). When VERSION rises (1.25.0 unbounded cache, 1.52.1
 * pre-1.52 slice URLs poisoned with whole tall pages), the first start empties the disk cache once so
 * clean copies take its place.
 */
export function startPictureCache(): void {
  if (started) return;
  started = true;
  try {
    Image.configureCache({
      maxDiskSize: LIMIT_MB * 1024 * 1024,
      maxMemoryCost: MEMORY_LIMIT_MB * 1024 * 1024,
      maxMemoryCount: MEMORY_LIMIT_COUNT,
    });
  } catch {
    // Android: its own ceiling
  }
  void loadRaw<number>(VERSION_KEY, 0).then(async (v) => {
    if (v >= VERSION) return;
    try {
      await Image.clearDiskCache();
    } catch {
      // tried again at the next start
      return;
    }
    await save(VERSION_KEY, VERSION);
  });
}

/** A page of this chapter was loaded from the server under `key` (`ahead`: for a chapter nobody has opened yet). */
export function notePage(chapterId: number, key: string, ahead = false): void {
  void list().then((r) => {
    let entry = r.find((e) => e.id === chapterId);
    if (!ahead && entry?.ahead) delete entry.ahead;
    if (!entry) {
      entry = { id: chapterId, keys: [], ...(ahead ? { ahead } : {}) };
      r.unshift(entry);
    } else if (r[0] !== entry && !(ahead && !entry.ahead)) {
      r.splice(r.indexOf(entry), 1);
      r.unshift(entry);
    }
    if (!entry.keys.includes(key)) {
      entry.keys.push(key);
      saveSoon();
    }
  });
}

/** Takes the pages of chapters read before the last few off the phone (when a chapter is closed). */
export async function forgetOldPages(): Promise<number> {
  const r = await list();
  // chapters fetched ahead have places of their own, so touching a few never pushes out what was just read
  let opened = 0;
  let ahead = 0;
  const old: Read = [];
  const stay = r.filter((e) => {
    const keep = (e.ahead ? ++ahead : ++opened) <= KEEP_CHAPTERS;
    if (!keep) old.push(e);
    return keep;
  });
  r.splice(0, r.length, ...stay);
  if (!old.length) return 0;
  saveSoon();
  let gone = 0;
  for (const e of old) {
    for (const key of e.keys) {
      try {
        const path = await Image.getCachePathAsync(key);
        if (!path) continue;
        const f = new File(path.startsWith('file:') ? path : `file://${path}`);
        if (f.exists) {
          f.delete();
          gone++;
        }
      } catch {
        // already gone
      }
    }
  }
  return gone;
}

/**
 * Bytes on the phone of the pictures kept for speed (and other passing files). Counted off the app's own
 * thread: `Directory.size` walks every file while the app stands still, and with many chapters saved that
 * held up Settings and its sheet for seconds (1.42.0). What saved chapters take is in their index.
 */
export async function keptBytes(): Promise<number> {
  try {
    const info = await getInfoAsync(Paths.cache.uri);
    return info.exists ? info.size : 0;
  } catch {
    return 0;
  }
}

/** Clears the pictures kept for speed. Saved chapters stay. */
export async function clearPictures(): Promise<void> {
  await Image.clearDiskCache();
  await Image.clearMemoryCache();
  read = [];
  void save(KEY, null);
}

export const pictureCacheSupported = true;
