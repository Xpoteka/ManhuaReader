/**
 * Web EPUB local cache using browser Cache Storage (docs/resilient-reading-paper.md §7.3).
 * Stores up to 3 opened EPUBs locally so re-opening or reading through dropouts needs zero
 * network round-trips; falls back cleanly to `remoteUrl` when Cache Storage is unavailable.
 */
export type ResolvedEpub = { url: string; release: () => void };

const CACHE_NAME = 'manhuareader-epubs-v1';
const MAX_CACHED_EPUBS = 3;

export async function resolveEpubUrl(bookId: number, remoteUrl: string): Promise<ResolvedEpub> {
  const noop = () => {};
  if (typeof caches === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { url: remoteUrl, release: noop };
  }
  try {
    const cache = await caches.open(CACHE_NAME);
    const key = new Request(`${globalThis.location?.origin ?? 'http://local'}/__mr_epub/${bookId}`);
    let res = await cache.match(key);
    if (!res) {
      const fetched = await fetch(remoteUrl);
      if (!fetched.ok) return { url: remoteUrl, release: noop };
      await cache.put(key, fetched.clone());
      res = fetched;
      // Keep Cache Storage bounded to the 3 most recent EPUBs
      const keys = await cache.keys();
      if (keys.length > MAX_CACHED_EPUBS) {
        for (const old of keys.slice(0, keys.length - MAX_CACHED_EPUBS)) {
          if (old.url !== key.url) await cache.delete(old);
        }
      }
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    return { url: blobUrl, release: () => URL.revokeObjectURL(blobUrl) };
  } catch {
    return { url: remoteUrl, release: noop };
  }
}
