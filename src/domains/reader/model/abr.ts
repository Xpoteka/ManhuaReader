/**
 * Buffer-driven Adaptive Bitrate (ABR) & Burst-and-Sleep prefetch controller (docs/resilient-reading-paper.md §7.4).
 *
 * Instead of trickling 1 page every 10–15 s (which pins LTE/5G modems in RRC_CONNECTED/tail states at 100%
 * duty cycle), this controller tracks the reader's scroll velocity (px/s) and the remaining cached pixel
 * horizon ahead of the viewport (`bufferSeconds`), then alternates between:
 *   - SLEEP:  buffer >= 150 s (or >= 180 s while bursting) -> zero network fetches, radio sleeps.
 *   - BURST:  buffer < 45 s -> fetch one coalesced burst up to 180 s buffer, piggybacking progress.
 *   - PANIC:  buffer < 12 s (every chapter starts here) -> on a connection known to be slow the next 2 items,
 *             ultra-lite; else a bounded batch (PANIC_ITEMS = 4) at the usual quality (1.52.1).
 *   - DEFER:  high error rate (> 0.4) with >= 20 s safety buffer -> exponential backoff to avoid cell-edge TX burn.
 */
import type { PageTier, PictureQuality } from '@/shared/lib/connection';

export type AbrMode = 'sleep' | 'burst' | 'panic' | 'defer';

export type AbrInput = {
  /** Estimated reading seconds of pages/slices already cached ahead of the viewport. */
  bufferSeconds: number;
  /** Harmonic-mean throughput in kB/s, or null if not yet measured. */
  throughputKBps: number | null;
  /** Recent request error rate (0..1). */
  errorRate: number;
  /** True when on metered cellular data. */
  cellular: boolean;
  /** True when network is offline/unreachable. */
  offline?: boolean;
  /** User's Picture Quality setting. */
  qualityPref: PictureQuality;
  /** True if the previous tick was actively refilling a burst (hysteresis). */
  wasBursting: boolean;
  /** Consecutive defer/backoff count (0 when healthy). */
  consecutiveErrors?: number;
};

export type AbrDecision = {
  mode: AbrMode;
  tier: PageTier;
  /** Target buffer horizon (seconds) to fill during this burst (0 when sleeping/deferred). */
  targetBufferSeconds: number;
  /** Maximum items to dispatch in this tick. */
  maxItems: number;
  /** Backoff delay (ms) when mode === 'defer'. */
  backoffMs: number;
};

export const SLEEP_ENTER_S = 180;
export const SLEEP_IDLE_S = 150;
export const BURST_LOW_WATER_S = 45;
export const PANIC_S = 12;
/** Slower than this (kB/s) with nothing ahead: lighter pictures, two at a time. */
export const SLOW_KBPS = 400;
export const PANIC_ITEMS = 4;
export const DEFER_MIN_BUFFER_S = 20;
export const DEFER_ERROR_RATE = 0.4;

const BACKOFF_STEPS_MS = [2_000, 5_000, 15_000];

export function decideAbr(input: AbrInput): AbrDecision {
  const { bufferSeconds, throughputKBps, errorRate, cellular, offline, qualityPref, wasBursting, consecutiveErrors = 0 } = input;

  if (offline) {
    return { mode: 'defer', tier: qualityPref === 'best' ? 'best' : 'lite', targetBufferSeconds: 0, maxItems: 0, backoffMs: BACKOFF_STEPS_MS[2] };
  }

  // Little or nothing ahead. Only a connection that is known to be slow is helped by lighter pictures: on any
  // other fetch a bounded initial batch (4) at the usual quality so cold opens don't flood Android's decode
  // pool; burst mode refills up to 8–12 once buffer is healthy (1.52.1).
  if (bufferSeconds < PANIC_S) {
    const slow = throughputKBps !== null && throughputKBps < SLOW_KBPS;
    const tier: PageTier = slow && qualityPref !== 'best' ? 'ultra' : pickTier(qualityPref, cellular, throughputKBps);
    return { mode: 'panic', tier, targetBufferSeconds: BURST_LOW_WATER_S, maxItems: slow ? 2 : PANIC_ITEMS, backoffMs: 0 };
  }

  // Severe packet loss / tunnel blackout with enough cushion left: stop burning cell-edge TX power
  if (errorRate > DEFER_ERROR_RATE && bufferSeconds >= DEFER_MIN_BUFFER_S) {
    const idx = Math.min(BACKOFF_STEPS_MS.length - 1, Math.max(0, consecutiveErrors));
    return { mode: 'defer', tier: qualityPref === 'best' ? 'best' : 'lite', targetBufferSeconds: 0, maxItems: 0, backoffMs: BACKOFF_STEPS_MS[idx] };
  }

  // Hysteretic sleep: once filled to 180 s (or already >= 150 s while idle), keep radio completely silent
  const sleepThreshold = wasBursting ? SLEEP_ENTER_S : SLEEP_IDLE_S;
  if (bufferSeconds >= sleepThreshold || (!wasBursting && bufferSeconds >= BURST_LOW_WATER_S)) {
    return { mode: 'sleep', tier: pickTier(qualityPref, cellular, throughputKBps), targetBufferSeconds: 0, maxItems: 0, backoffMs: 0 };
  }

  // Burst refill: saturate the link once up to 180 s ahead, then sleep
  const tier = pickTier(qualityPref, cellular, throughputKBps);
  const maxItems = throughputKBps !== null && throughputKBps > 2_500 && !cellular ? 12 : 8;
  return { mode: 'burst', tier, targetBufferSeconds: SLEEP_ENTER_S, maxItems, backoffMs: 0 };
}

function pickTier(qualityPref: PictureQuality, cellular: boolean, throughputKBps: number | null): PageTier {
  if (qualityPref === 'best') return 'best';
  if (qualityPref === 'saver') return 'lite';
  if (throughputKBps !== null && throughputKBps < 150) return 'ultra';
  if (cellular || (throughputKBps !== null && throughputKBps < 450)) return 'lite';
  return 'normal';
}

export const DEFAULT_VELOCITY_PX_S = 250;
export const MIN_VELOCITY_PX_S = 80;
export const MAX_VELOCITY_PX_S = 1_200;

/** Tracks rolling vertical scroll velocity (px/s), clamped to sensible human reading speeds. */
export class VelocityTracker {
  private velocity = DEFAULT_VELOCITY_PX_S;
  private lastY: number | null = null;
  private lastAt: number | null = null;

  /** Records a scroll position (points/px) at `nowMs`. Ignores pauses > 15 s and backwards flicks. */
  record(y: number, nowMs: number): number {
    if (this.lastY !== null && this.lastAt !== null) {
      const dt = (nowMs - this.lastAt) / 1000;
      const dy = y - this.lastY;
      if (dt >= 0.25 && dt <= 15 && dy > 20) {
        const inst = Math.min(MAX_VELOCITY_PX_S, Math.max(MIN_VELOCITY_PX_S, dy / dt));
        this.velocity = this.velocity * 0.75 + inst * 0.25;
      }
    }
    this.lastY = y;
    this.lastAt = nowMs;
    return this.velocity;
  }

  get(): number {
    return this.velocity;
  }

  reset(): void {
    this.velocity = DEFAULT_VELOCITY_PX_S;
    this.lastY = null;
    this.lastAt = null;
  }
}

/** Converts cached pixel/point height ahead of the viewport into seconds of reading buffer. */
export function bufferSeconds(cachedPixelsAhead: number, velocityPxPerSec = DEFAULT_VELOCITY_PX_S): number {
  const v = Math.min(MAX_VELOCITY_PX_S, Math.max(MIN_VELOCITY_PX_S, velocityPxPerSec));
  return Math.max(0, cachedPixelsAhead) / v;
}
