import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clientCodecs,
  errorRate,
  estimatedRttMs,
  isCellular,
  isOnline,
  lite,
  meter,
  pageQuality,
  pagesAhead,
  recordOutcome,
  resetConnection,
  sample,
  setNetworkForTest,
  setPictureQuality,
  subscribeReachability,
  throughputKBps,
} from './connection';
import { pageVariant, withVariant } from '@/domains/reader/services/pageSource';

vi.mock('expo-network', () => ({
  getNetworkStateAsync: vi.fn(() => Promise.resolve({})),
  addNetworkStateListener: vi.fn(),
  NetworkStateType: { CELLULAR: 'CELLULAR', WIFI: 'WIFI', NONE: 'NONE' },
}));

describe('picture quality and network telemetry', () => {
  beforeEach(resetConnection);

  it('stays full on a fast connection and bursts more pages ahead', () => {
    expect(lite()).toBe(false);
    expect(pagesAhead()).toBe(6);
    sample(2_000_000, 400); // 5 MB/s
    expect(lite()).toBe(false);
    expect(pagesAhead()).toBe(8);
  });

  it('uses harmonic mean so a single fast spike cannot hide sustained slowness, with hysteresis back up', () => {
    sample(600_000, 3_000); // 200 kB/s
    expect(lite()).toBe(true);
    expect(pagesAhead()).toBe(4); // burst-friendly even on lite
    sample(600_000, 1_000); // 600 kB/s: harmonic mean ~300 kB/s, still lite
    expect(lite()).toBe(true);
    for (let i = 0; i < 5; i++) sample(2_000_000, 500); // 4 MB/s fills the 5-sample window
    expect(lite()).toBe(false);
    expect(throughputKBps()).toBeCloseTo(4_000, 0);
  });

  it('samples compressed slices down to 8 kB while ignoring tiny sub-8 kB icons', () => {
    sample(4_000, 1_000); // 4 kB: ignored
    expect(throughputKBps()).toBeNull();
    expect(lite()).toBe(false);

    sample(25_000, 200); // 25 kB compressed slice at 125 kB/s -> detected!
    expect(throughputKBps()).toBeCloseTo(125, 0);
    expect(lite()).toBe(true);
  });

  it('separates TTFB/RTT from body throughput and tracks rolling error rate', () => {
    sample(200_000, 700, 200); // 200 ms TTFB, 500 ms body -> 400 kB/s body speed
    expect(estimatedRttMs()).toBe(200);
    expect(throughputKBps()).toBeCloseTo(400, 0);

    recordOutcome(false);
    recordOutcome(false);
    expect(errorRate()).toBeCloseTo(2 / 3, 2);
  });

  it('tracks cellular state and notifies subscribers on offline -> online recovery', () => {
    const events: boolean[] = [];
    const unsub = subscribeReachability((ok) => events.push(ok));
    setNetworkForTest({ cellular: true, online: false });
    expect(isCellular()).toBe(true);
    expect(isOnline()).toBe(false);
    setNetworkForTest({ cellular: true, online: true });
    expect(isOnline()).toBe(true);
    expect(events).toEqual([false, true]);
    unsub();
  });

  it('the setting overrides connection quality', () => {
    setPictureQuality('saver');
    expect(lite()).toBe(true);
    expect(pageQuality()).toBe('lite');
    setPictureQuality('best');
    sample(600_000, 3_000);
    expect(lite()).toBe(false);
    expect(pageQuality()).toBe('best');
    setPictureQuality('auto');
    expect(pageQuality()).toBe('lite'); // it is slow now
  });

  it('times only pages from the network, records errors, and cancels leaked entries on unmount', () => {
    meter.start('a');
    meter.progress('a', 900_000);
    meter.end('a', 'disk');
    expect(lite()).toBe(false);
    meter.start('errored');
    expect(meter.size()).toBe(1);
    meter.error('errored');
    expect(meter.size()).toBe(0);
    expect(errorRate()).toBe(1);
    meter.start('unmounted');
    meter.cancel('unmounted');
    expect(meter.size()).toBe(0);
  });

  describe('what a loaded page says about the speed', () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    /** A page of `bytes`: the server takes `wait` ms, the bytes after the first 8 kB `body` ms, drawing it 300 ms. */
    const load = (bytes: number, wait: number, body: number) => {
      meter.start('p');
      vi.advanceTimersByTime(wait);
      meter.progress('p', bytes, body ? 8_000 : bytes);
      if (body) {
        vi.advanceTimersByTime(body);
        meter.progress('p', bytes, bytes);
      }
      vi.advanceTimersByTime(300);
      meter.end('p', 'none');
    };

    it('small pages that waited for the server do not make a good connection slow', () => {
      for (let i = 0; i < 5; i++) load(30_000, 600, 0);
      expect(throughputKBps()).toBeNull();
      expect(pageQuality()).toBe('normal');
      expect(errorRate()).toBe(0);
    });

    it('counts neither the wait before nor the drawing after', () => {
      load(508_000, 900, 100);
      expect(throughputKBps()).toBeCloseTo(5_000, 0);
    });

    it('a slow connection is still found out', () => {
      load(208_000, 50, 1_000);
      expect(throughputKBps()).toBeCloseTo(200, 0);
      expect(pageQuality()).toBe('lite');
    });
  });

  it('advertises valid codec capabilities', () => {
    expect(clientCodecs()).toMatch(/webp/);
  });
});

describe('which copy of a page', () => {
  it('a good connection: the copy as wide as shown (with 12% slack and pageWidth cap), in the server steps', () => {
    expect(pageVariant(1600, 390, 3, 'normal')).toBe('w=1080');
    expect(pageVariant(1600, 700, 2, 'normal')).toBe('w=1440');
    expect(pageVariant(800, 390, 3, 'normal')).toBe('w=1080');
    expect(pageVariant(null, 320, 2, 'normal')).toBe('w=720');
  });

  it('best: the scan itself, unless far wider than shown', () => {
    expect(pageVariant(800, 390, 3, 'best')).toBe('');
    expect(pageVariant(null, 390, 3, 'best')).toBe('');
    expect(pageVariant(2400, 390, 2, 'best')).toBe('w=720');
  });

  it('lite and ultra: lighter copies for cellular/slow and emergency low-buffer rescue', () => {
    expect(pageVariant(800, 390, 3, 'lite')).toBe('w=720&lite=1');
    expect(pageVariant(1600, 500, 3, 'lite')).toBe('w=1080&lite=1');
    expect(pageVariant(800, 320, 2, 'lite')).toBe('w=720&lite=1');
    expect(pageVariant(800, 390, 3, 'ultra')).toBe('w=480&lite=1&ultra=1');
  });

  it('adds it to the address', () => {
    expect(withVariant('/api/chapters/1/pages/0?v=x', 'w=720&lite=1')).toBe('/api/chapters/1/pages/0?v=x&w=720&lite=1');
    expect(withVariant('/api/chapters/1/pages/0?v=x', '')).toBe('/api/chapters/1/pages/0?v=x');
  });
});
