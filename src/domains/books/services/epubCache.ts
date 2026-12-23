/**
 * Local EPUB archive cache on Android and iOS (docs/resilient-reading-paper.md §7.3).
 *
 * Typical EPUB novels are 0.5–4 MB. Caching the last 3 opened EPUBs under `<cache>/epubs/` lets
 * the WebView reader load directly from local bytes on reopen and read 100% offline with zero
 * cellular radio wakeups. Oversized illustrated EPUBs (> 12 MB) or cache errors fall back smoothly
 * to the remote server URL.
 */
import { Directory, File, Paths } from 'expo-file-system';

import { loadRaw, save } from '@/shared/lib/store';

const LRU_KEY = 'manhuareader.epubCache';
const MAX_CACHED_EPUBS = 3;
/** Maximum EPUB size to inline across the Expo DOM WebView prop bridge. */
const MAX_INLINE_BYTES = 12 * 1024 * 1024;

export type ResolvedEpub = { url: string; release: () => void };

const cacheDir = () => new Directory(Paths.cache, 'epubs');

async function touchLru(bookId: number): Promise<void> {
  const prev = await loadRaw<number[]>(LRU_KEY, []);
  const next = [bookId, ...prev.filter((id) => id !== bookId)];
  while (next.length > MAX_CACHED_EPUBS) {
    const oldest = next.pop();
    if (oldest !== undefined) {
      try {
        const f = new File(cacheDir(), `${oldest}.epub`);
        if (f.exists) f.delete();
      } catch {
        // already gone
      }
    }
  }
  await save(LRU_KEY, next);
}

/**
 * Ensures the EPUB is cached on disk (LRU max 3) and returns a `data:` URI for zero-radio WebView
 * playback, falling back to `remoteUrl` on oversized books or any error.
 */
export async function resolveEpubUrl(bookId: number, remoteUrl: string): Promise<ResolvedEpub> {
  const noop = () => {};
  try {
    const dir = cacheDir();
    dir.create({ idempotent: true, intermediates: true });
    const file = new File(dir, `${bookId}.epub`);
    if (!file.exists || file.size <= 0) {
      await File.downloadFileAsync(remoteUrl, file, { idempotent: true });
    }
    if (!file.exists || file.size <= 0) return { url: remoteUrl, release: noop };
    await touchLru(bookId);
    if (file.size > MAX_INLINE_BYTES) return { url: remoteUrl, release: noop };
    const b64 = await file.base64();
    if (!b64) return { url: remoteUrl, release: noop };
    return { url: `data:application/epub+zip;base64,${b64}`, release: noop };
  } catch {
    return { url: remoteUrl, release: noop };
  }
}
