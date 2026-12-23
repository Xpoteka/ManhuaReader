/**
 * Connection telemetry, quality selection, reachability tracking, and codec capability negotiation.
 *
 * Improvements over 1.25.0 (see docs/resilient-reading-paper.md):
 * - Lowers MIN_SAMPLE_BYTES to 8 KB so well-compressed slices & B&W VP8L pages still feed telemetry.
 * - Uses a 5-sample harmonic mean for throughput (resistant to transient 5G bursts) instead of EMA.
 * - Tracks separate TTFB/RTT estimate and rolling request error rate (proxy for poor RSRP / tunnel loss).
 * - Exposes `isCellular()`, `isOnline()`, and `subscribeReachability()` so readers retry cleanly after
 *   signal drops and background watchers never wake a sleeping cellular modem.
 * - Advertises hardware-friendly image codec capabilities (`X-MR-Codecs`) so older phones avoid
 *   battery-draining software AV1 decoding while modern SoCs / browsers receive AVIF/JXL.
 */
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState, NetworkStateType } from 'expo-network';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';

export type PictureQuality = 'auto' | 'saver' | 'best';
export type PageTier = 'best' | 'normal' | 'lite' | 'ultra';

/** Bytes a millisecond (= kB/s): slower than SLOW is slow; faster than FAST again is fast (hysteresis). */
const SLOW = 400;
const FAST = 900;
/**
 * Compressed webtoon slices and B&W lossless manga pages can be 13–45 kB: keeping the floor at 8 kB
 * avoids throwing away telemetry on well-compressed pages while still skipping tiny headers/icons.
 */
export const MIN_SAMPLE_BYTES = 8_000;
const SPEED_WINDOW = 5;
const OUTCOME_WINDOW = 10;

let quality: PictureQuality = 'auto';
let cellular = false;
let online = true;
/** Last SPEED_WINDOW throughput samples in bytes/ms (= kB/s); harmonic mean gives steady speed. */
let speedSamples: number[] = [];
/** EWMA of TTFB/RTT in ms when measured separately, or null. */
let rttMs: number | null = null;
/** Rolling request success/error window (true = ok, false = error). */
let outcomes: boolean[] = [];
let slow = false;
let started = false;
const listeners = new Set<() => void>();
const reachabilityListeners = new Set<(online: boolean) => void>();

function changed() {
  for (const l of listeners) l();
}

function harmonicMean(vals: readonly number[]): number | null {
  if (!vals.length) return null;
  let inv = 0;
  for (const v of vals) inv += 1 / Math.max(v, 0.1);
  return vals.length / inv;
}

function onState(s: NetworkState) {
  const wasLite = lite();
  const wasOnline = online;
  const wasCellular = cellular;
  cellular = s.type === NetworkStateType.CELLULAR;
  // Treat undefined as online (older platforms / test mocks omit isConnected/isInternetReachable).
  online = s.isConnected !== false && s.isInternetReachable !== false;
  if (online !== wasOnline) {
    for (const l of reachabilityListeners) l(online);
  }
  if (lite() !== wasLite || cellular !== wasCellular || online !== wasOnline) changed();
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
  if (Platform.OS === 'web' && typeof globalThis.addEventListener === 'function') {
    const onOnline = () => onState({ isConnected: true, isInternetReachable: true, type: NetworkStateType.WIFI });
    const onOffline = () => onState({ isConnected: false, isInternetReachable: false, type: NetworkStateType.NONE });
    globalThis.addEventListener('online', onOnline);
    globalThis.addEventListener('offline', onOffline);
  }
}

/** The Picture quality setting. */
export function setPictureQuality(q: PictureQuality): void {
  if (q === quality) return;
  quality = q;
  changed();
}

/** For tests and callers simulating network transitions. */
export function setNetworkForTest(opts: { cellular?: boolean; online?: boolean }): void {
  onState({
    type: opts.cellular ? NetworkStateType.CELLULAR : NetworkStateType.WIFI,
    isConnected: opts.online ?? true,
    isInternetReachable: opts.online ?? true,
  });
}

/** Records a completed request outcome (ok vs transport error) for cell-edge / blackout detection. */
export function recordOutcome(ok: boolean): void {
  outcomes.push(ok);
  if (outcomes.length > OUTCOME_WINDOW) outcomes.shift();
}

/** Recent transport error rate (0..1) over the rolling window. */
export function errorRate(): number {
  if (!outcomes.length) return 0;
  let errs = 0;
  for (const ok of outcomes) if (!ok) errs++;
  return errs / outcomes.length;
}

/** Harmonic mean throughput in kB/s (bytes/ms), or null before enough bytes have arrived. */
export function throughputKBps(): number | null {
  return harmonicMean(speedSamples);
}

/** Estimated RTT/TTFB in ms, or null. */
export function estimatedRttMs(): number | null {
  return rttMs;
}

/** Whether the device is currently on metered cellular data. */
export function isCellular(): boolean {
  return cellular;
}

/** Whether the device currently reports network reachability. */
export function isOnline(): boolean {
  return online;
}

/** Subscribe to offline <-> online transitions (returns unsubscribe). */
export function subscribeReachability(listener: (nowOnline: boolean) => void): () => void {
  reachabilityListeners.add(listener);
  return () => reachabilityListeners.delete(listener);
}

/** A page or slice came from the network: `bytes` in `ms` (optional separate `ttfbMs`). */
export function sample(bytes: number, ms: number, ttfbMs?: number): void {
  recordOutcome(true);
  if (ttfbMs !== undefined && ttfbMs > 0 && Number.isFinite(ttfbMs)) {
    rttMs = rttMs === null ? ttfbMs : rttMs * 0.7 + ttfbMs * 0.3;
  }
  if (bytes < MIN_SAMPLE_BYTES || ms <= 0) return;
  const bodyMs = ttfbMs !== undefined && ttfbMs > 0 && ms > ttfbMs ? ms - ttfbMs : ms;
  const v = bytes / Math.max(1, bodyMs);
  speedSamples.push(v);
  if (speedSamples.length > SPEED_WINDOW) speedSamples.shift();
  const h = harmonicMean(speedSamples)!;
  const was = lite();
  if (!slow && h < SLOW) slow = true;
  else if (slow && h > FAST) slow = false;
  if (lite() !== was) changed();
}

/** Lighter pictures now: data saver, mobile data, or a slow connection (unless the setting says Best). */
export function lite(): boolean {
  if (quality === 'saver') return true;
  if (quality === 'best') return false;
  return cellular || slow;
}

/** Current PictureQuality user setting. */
export function pictureQualitySetting(): PictureQuality {
  return quality;
}

/**
 * Which copy to ask for: 'lite' (light WebP/AVIF), 'normal' (sharp WebP/AVIF at a fifth of scan bytes),
 * or 'best' (original scan when explicitly chosen).
 */
export function pageQuality(): 'best' | 'normal' | 'lite' {
  if (quality === 'best') return 'best';
  return lite() ? 'lite' : 'normal';
}

/**
 * How many pages/slices to burst-prefetch ahead of the reading place.
 * Even in lite/cellular mode we fetch a coalesced burst of 4 (rather than trickling 1–2) so the
 * cellular modem completes its burst and drops back to RRC_IDLE instead of staying tail-pinned.
 */
export function pagesAhead(): number {
  const h = harmonicMean(speedSamples);
  if (lite()) return 4;
  return h !== null && h > FAST * 3 ? 8 : 6;
}

/**
 * Codec capability list sent to the server (`X-MR-Codecs`) so the server only sends AVIF to clients
 * with modern OS/hardware decoding (avoiding battery-heavy software AV1 on legacy mobile CPUs).
 */
export function clientCodecs(): string {
  if (Platform.OS === 'web') return 'avif,webp';
  const ver = typeof Platform.Version === 'string' ? parseFloat(Platform.Version) : Platform.Version;
  // iOS 17+ / Android 14+ (API 34+) have mature system AVIF decoders and modern SoC AV1 paths
  if (Platform.OS === 'ios' && Number.isFinite(ver) && ver >= 17) return 'avif,webp';
  if (Platform.OS === 'android' && Number.isFinite(ver) && ver >= 34) return 'avif,webp';
  return 'webp';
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
 * Times the pages/slices the readers load: `start` when a load begins, `progress` with total bytes
 * (also capturing first-byte TTFB), `end` when finished (network loads only), `error` on failure.
 */
const loading = new Map<string, { at: number; firstByteAt: number | null; bytes: number }>();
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
    loading.set(key, { at: now, firstByteAt: null, bytes: 0 });
  },
  progress(key: string, total: number) {
    const l = loading.get(key);
    if (!l) return;
    if (l.firstByteAt === null) l.firstByteAt = Date.now();
    if (total > 0) l.bytes = total;
  },
  end(key: string, cacheType: string | undefined) {
    const l = loading.get(key);
    loading.delete(key);
    if (l && cacheType === 'none') {
      const now = Date.now();
      const ttfb = l.firstByteAt !== null ? l.firstByteAt - l.at : undefined;
      sample(l.bytes, now - l.at, ttfb);
    }
  },
  error(key: string) {
    const had = loading.delete(key);
    if (had) recordOutcome(false);
  },
  /** Drops an in-flight entry when a view unmounts so the map never leaks. */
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
  online = true;
  speedSamples = [];
  rttMs = null;
  outcomes = [];
  slow = false;
  loading.clear();
}
