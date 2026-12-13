/**
 * How good the connection is, and so how heavy the pictures may be (1.25.0).
 *
 * Like a video app that drops to a lower quality when the network is poor, the reader asks for lighter
 * pages on mobile data and when pages come in slowly, and looks fewer pages ahead there. On a good
 * connection it loads the server's WebP copy of a page (it looks the same, at a fifth of the scan's bytes
 * or less) and more pages ahead, so a fast connection never waits. How fast pages come in is measured from the pages themselves
 * (bytes over time of those that came from the network), so a slow Wi-Fi counts as slow too.
 *
 * Settings > Reading > Picture quality overrides it: "Data saver" always lite, "Best" the scans themselves.
 * Kept outside React: a change of connection must not redraw every cover.
 */
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState, NetworkStateType } from 'expo-network';
import { useSyncExternalStore } from 'react';

export type PictureQuality = 'auto' | 'saver' | 'best';

/** Bytes a millisecond (= kB/s): slower than this is slow; faster than FAST again is fast (a gap, so it doesn't flicker). */
const SLOW = 400;
const FAST = 900;
/** Pages smaller than this say more about the time to answer than about the connection. */
const MIN_SAMPLE_BYTES = 60_000;

let quality: PictureQuality = 'auto';
let cellular = false;
/** Recent speed, bytes a millisecond (a moving average), or null before the first page. */
let speed: number | null = null;
let slow = false;
let started = false;
const listeners = new Set<() => void>();

function changed() {
  for (const l of listeners) l();
}

function onState(s: NetworkState) {
  const was = lite();
  cellular = s.type === NetworkStateType.CELLULAR;
  if (lite() !== was) changed();
}

/** Starts following the connection (once, when the app starts). */
export function startConnection(): void {
  if (started) return;
  started = true;
  try {
    void getNetworkStateAsync()
      .then(onState)
      .catch(() => {});
    addNetworkStateListener(onState);
  } catch {
    // no network module (tests): the measured speed decides alone
  }
}

/** The Picture quality setting. */
export function setPictureQuality(q: PictureQuality): void {
  if (q === quality) return;
  quality = q;
  changed();
}

/** A page came from the network: `bytes` in `ms`. */
export function sample(bytes: number, ms: number): void {
  if (bytes < MIN_SAMPLE_BYTES || ms <= 0) return;
  const v = bytes / ms;
  speed = speed === null ? v : speed * 0.7 + v * 0.3;
  const was = lite();
  if (!slow && speed < SLOW) slow = true;
  else if (slow && speed > FAST) slow = false;
  if (lite() !== was) changed();
}

/** Lighter pictures now: data saver, mobile data, or a slow connection (unless the setting says Best). */
export function lite(): boolean {
  if (quality === 'saver') return true;
  if (quality === 'best') return false;
  return cellular || slow;
}

/**
 * Which pages to ask for: 'lite' (a light WebP), 'normal' (a WebP close to the scan, a fifth of its bytes
 * or less: what Automatic loads on a good connection), or 'best' (the scan itself, only with the setting).
 */
export function pageQuality(): 'best' | 'normal' | 'lite' {
  if (quality === 'best') return 'best';
  return lite() ? 'lite' : 'normal';
}

/** How many pages to load ahead of the one being read. */
export function pagesAhead(): number {
  if (lite()) return 2;
  return speed !== null && speed > FAST * 3 ? 6 : 4;
}

/** What the setting page shows under "Picture quality" for Automatic. */
export function connectionNote(): 'cellular' | 'slow' | 'fast' {
  return cellular ? 'cellular' : slow ? 'slow' : 'fast';
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** `lite()`, redrawing when it changes. */
export function useLite(): boolean {
  return useSyncExternalStore(subscribe, lite, lite);
}

/**
 * Times the pages the readers load: `start` when a page begins to load, `progress` with its size,
 * `end` when it is there (only those from the network count).
 */
const loading = new Map<string, { at: number; bytes: number }>();
const MAX_TRACKED = 64;
const STALE_MS = 60_000;

function pruneStale(now: number) {
  if (loading.size < MAX_TRACKED) return;
  for (const [k, v] of loading) if (now - v.at > STALE_MS) loading.delete(k);
}

export const meter = {
  start(key: string) {
    const now = Date.now();
    pruneStale(now);
    loading.set(key, { at: now, bytes: 0 });
  },
  progress(key: string, total: number) {
    const l = loading.get(key);
    if (l && total > 0) l.bytes = total;
  },
  end(key: string, cacheType: string | undefined) {
    const l = loading.get(key);
    loading.delete(key);
    if (l && cacheType === 'none') sample(l.bytes, Date.now() - l.at);
  },
  /** Drops an in-flight entry when a load errors or its view unmounts so the map never leaks. */
  cancel(key: string) {
    loading.delete(key);
  },
  /** For tests. */
  size() {
    return loading.size;
  },
};

/** For the tests. */
export function resetConnection(): void {
  quality = 'auto';
  cellular = false;
  speed = null;
  slow = false;
}
