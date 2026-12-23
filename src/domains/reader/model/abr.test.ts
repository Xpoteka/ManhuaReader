import { describe, expect, it } from 'vitest';

import { bufferSeconds, decideAbr, DEFAULT_VELOCITY_PX_S, MAX_VELOCITY_PX_S, MIN_VELOCITY_PX_S, VelocityTracker } from './abr';

describe('buffer-driven ABR & burst-and-sleep controller', () => {
  it('sleeps when buffer is comfortably full to let the cellular radio drop to RRC_IDLE', () => {
    const d = decideAbr({ bufferSeconds: 160, throughputKBps: 250, errorRate: 0, cellular: true, qualityPref: 'auto', wasBursting: false });
    expect(d.mode).toBe('sleep');
    expect(d.maxItems).toBe(0);
    // Hysteresis: idle above low-water (45s) stays asleep until buffer drains below 45s
    const idle = decideAbr({ bufferSeconds: 90, throughputKBps: 250, errorRate: 0, cellular: true, qualityPref: 'auto', wasBursting: false });
    expect(idle.mode).toBe('sleep');
  });

  it('bursts once buffer drops below low-water mark and stays bursting until high-water (180 s)', () => {
    const start = decideAbr({ bufferSeconds: 30, throughputKBps: 250, errorRate: 0, cellular: true, qualityPref: 'auto', wasBursting: false });
    expect(start.mode).toBe('burst');
    expect(start.tier).toBe('lite');
    expect(start.targetBufferSeconds).toBe(180);
    expect(start.maxItems).toBe(8);

    const cont = decideAbr({ bufferSeconds: 100, throughputKBps: 250, errorRate: 0, cellular: true, qualityPref: 'auto', wasBursting: true });
    expect(cont.mode).toBe('burst');

    const done = decideAbr({ bufferSeconds: 185, throughputKBps: 250, errorRate: 0, cellular: true, qualityPref: 'auto', wasBursting: true });
    expect(done.mode).toBe('sleep');
  });

  it('drops to panic ultra-lite tier and cancels low-priority prefetch when buffer < 12 s', () => {
    const panic = decideAbr({ bufferSeconds: 5, throughputKBps: 180, errorRate: 0.1, cellular: true, qualityPref: 'auto', wasBursting: true });
    expect(panic.mode).toBe('panic');
    expect(panic.tier).toBe('ultra');
    expect(panic.cancelLowPriority).toBe(true);
    expect(panic.maxItems).toBe(2);

    // Best setting overrides quality downgrade even in panic
    const best = decideAbr({ bufferSeconds: 5, throughputKBps: 180, errorRate: 0, cellular: true, qualityPref: 'best', wasBursting: true });
    expect(best.tier).toBe('best');
  });

  it('defers with exponential backoff under heavy packet loss when safety cushion exists', () => {
    const d0 = decideAbr({ bufferSeconds: 35, throughputKBps: 120, errorRate: 0.5, cellular: true, qualityPref: 'auto', wasBursting: false, consecutiveErrors: 0 });
    expect(d0.mode).toBe('defer');
    expect(d0.backoffMs).toBe(2_000);
    const d1 = decideAbr({ bufferSeconds: 35, throughputKBps: 120, errorRate: 0.5, cellular: true, qualityPref: 'auto', wasBursting: false, consecutiveErrors: 1 });
    expect(d1.backoffMs).toBe(5_000);
    const d2 = decideAbr({ bufferSeconds: 35, throughputKBps: 120, errorRate: 0.5, cellular: true, qualityPref: 'auto', wasBursting: false, consecutiveErrors: 5 });
    expect(d2.backoffMs).toBe(15_000);
  });

  it('defers immediately when offline', () => {
    const d = decideAbr({ bufferSeconds: 4, throughputKBps: null, errorRate: 0, cellular: false, offline: true, qualityPref: 'auto', wasBursting: false });
    expect(d.mode).toBe('defer');
    expect(d.maxItems).toBe(0);
    expect(d.cancelLowPriority).toBe(true);
  });

  it('tracks clamped scroll velocity and converts cached pixels to buffer seconds', () => {
    const tracker = new VelocityTracker();
    expect(tracker.get()).toBe(DEFAULT_VELOCITY_PX_S);
    tracker.record(0, 1_000);
    // Fast fling (5000 px in 1 s) clamps at MAX_VELOCITY_PX_S
    tracker.record(5_000, 2_000);
    expect(tracker.get()).toBeLessThanOrEqual(MAX_VELOCITY_PX_S);
    expect(tracker.get()).toBeGreaterThan(DEFAULT_VELOCITY_PX_S);

    // Slow crawl clamps at MIN_VELOCITY_PX_S
    tracker.reset();
    tracker.record(0, 0);
    tracker.record(30, 10_000); // 3 px/s -> clamped to 80 px/s
    expect(tracker.get()).toBeLessThan(DEFAULT_VELOCITY_PX_S);
    expect(tracker.get()).toBeGreaterThanOrEqual(MIN_VELOCITY_PX_S);

    expect(bufferSeconds(25_000, 250)).toBe(100);
    expect(bufferSeconds(0, 250)).toBe(0);
  });
});
