// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STALE_MS, STALL_MS } from '../model/pictureRetry';
import { forgetLoads, isShowing } from '../services/pictureLoads';
import { usePictureRetry } from './usePictureRetry';
import { resetConnection, setNetworkForTest } from '@/shared/lib/connection';

const URI = 'http://s/api/chapters/1/pages/0';
const start = () => {
  const onFailed = vi.fn();
  return { ...renderHook(({ uri }) => usePictureRetry(uri, onFailed), { initialProps: { uri: URI } }), onFailed };
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  resetConnection();
  forgetLoads();
});
afterEach(() => {
  vi.useRealTimers();
  Platform.OS = 'ios';
});

describe('usePictureRetry', () => {
  it('asks again after 1, 3 and 8 seconds on HTTP errors without incrementing stalls, then waits for a tap', async () => {
    const { result } = start();
    let turn = 0;
    for (const wait of [1_000, 3_000, 8_000]) {
      act(() => result.current.failed());
      await pass(wait - 1);
      expect(result.current.turn).toBe(turn);
      await pass(1);
      expect(result.current.turn).toBe(++turn);
      expect(result.current.stalls).toBe(0);
      expect(result.current.gaveUp).toBe(false);
    }
    act(() => result.current.failed());
    expect(result.current.gaveUp).toBe(true);
    expect(isShowing(URI)).toBe(false);
    await pass(60_000);
    expect(result.current.turn).toBe(3);
    act(() => result.current.tapped());
    expect(result.current).toMatchObject({ turn: 4, stalls: 0, gaveUp: false });
  });

  it('does not stall or claim showing before layout with non-zero size or load start', async () => {
    const { result, onFailed } = start();
    expect(isShowing(URI)).toBe(false);
    await pass(STALL_MS * 4);
    expect(onFailed).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ turn: 0, stalls: 0, gaveUp: false });
    expect(isShowing(URI)).toBe(false);

    // Zero-dimension layouts (clipped/unmeasured cells) never arm the stall timer
    act(() => result.current.laidOut(0, 600));
    act(() => result.current.laidOut(390, 0));
    await pass(STALL_MS * 4);
    expect(onFailed).not.toHaveBeenCalled();
    expect(isShowing(URI)).toBe(false);

    // Network flap on an unmeasured cell does not trigger retries
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current.turn).toBe(0);
  });

  it('a request that says nothing for 18 seconds counts as a stall, one that moves does not', async () => {
    const { result, onFailed } = start();
    act(() => result.current.heard());
    expect(isShowing(URI)).toBe(true);
    await pass(STALL_MS - 1);
    act(() => result.current.heard()); // bytes came
    await pass(STALL_MS - 1);
    expect(onFailed).not.toHaveBeenCalled();
    await pass(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(result.current).toMatchObject({ turn: 1, stalls: 1 });
  });

  it('catches a lost load-start once laid out with non-zero size, including hung retries', async () => {
    const { result, onFailed } = start();
    act(() => result.current.laidOut(390, 600));
    expect(isShowing(URI)).toBe(true);

    // Repeated layout passes while loading do not reset the stall clock
    await pass(STALL_MS - 100);
    act(() => result.current.laidOut(390, 600));
    await pass(100);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(result.current).toMatchObject({ turn: 1, stalls: 1 });

    // The retry hangs without firing onLoadStart as well
    await pass(STALL_MS);
    expect(onFailed).toHaveBeenCalledTimes(2);
    await pass(3_000);
    expect(result.current).toMatchObject({ turn: 2, stalls: 2 });
  });

  it('keeps stalls unchanged on HTTP error after an earlier stall, and increments stalls on tap after stall-induced give-up', async () => {
    const { result } = start();
    act(() => result.current.laidOut(390, 600));
    await pass(STALL_MS + 1_000);
    expect(result.current).toMatchObject({ turn: 1, stalls: 1 });

    // HTTP error after a stall does not bump stalls again
    act(() => result.current.failed());
    await pass(3_000);
    expect(result.current).toMatchObject({ turn: 2, stalls: 1 });

    // Remaining attempts stall until gaveUp
    await pass(STALL_MS + 8_000);
    expect(result.current).toMatchObject({ turn: 3, stalls: 2 });
    await pass(STALL_MS);
    expect(result.current.gaveUp).toBe(true);
    expect(isShowing(URI)).toBe(false);

    // Tapping after a stall-induced give-up bumps stalls to escape the wedged request
    act(() => result.current.tapped());
    expect(result.current).toMatchObject({ turn: 4, stalls: 3, gaveUp: false });
    expect(isShowing(URI)).toBe(true);
  });

  it('disarms the stall clock and releases showing if collapsed to zero size before loading completes', async () => {
    const { result, onFailed } = start();
    act(() => result.current.laidOut(390, 600));
    expect(isShowing(URI)).toBe(true);
    await pass(5_000);
    act(() => result.current.laidOut(0, 0));
    expect(isShowing(URI)).toBe(false);
    await pass(60_000);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('a picture that arrived is left alone even if layout or network changes afterwards', async () => {
    const { result, onFailed } = start();
    act(() => result.current.heard());
    act(() => result.current.loaded());
    expect(isShowing(URI)).toBe(false);
    act(() => result.current.laidOut(390, 600));
    expect(isShowing(URI)).toBe(false);
    await pass(60_000);
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(onFailed).not.toHaveBeenCalled();
    expect(result.current.turn).toBe(0);
    expect(isShowing(URI)).toBe(false);
  });

  it('the connection coming back asks at once, incrementing stalls only for stale silent loads', async () => {
    const { result } = start();
    act(() => result.current.failed());
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current).toMatchObject({ turn: 1, stalls: 0 });

    // Stale silent load on reconnect escapes the dead socket
    act(() => result.current.heard());
    await pass(STALE_MS);
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current).toMatchObject({ turn: 2, stalls: 1 });

    // Given up after HTTP errors retries on reconnect without bumping stalls
    for (const wait of [1_000, 3_000, 8_000, 0]) {
      act(() => result.current.failed());
      await pass(wait);
    }
    expect(result.current.gaveUp).toBe(true);
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current).toMatchObject({ turn: 6, stalls: 1, gaveUp: false });
  });

  it('retries immediately uncached on first rejected slice ratio, then hides poisoned image and backs off if still bad', async () => {
    const { result, onFailed } = start();
    act(() => result.current.laidOut(390, 780));

    // First rejected load (e.g. poisoned disk cache): retries immediately with fresh = 1
    act(() => result.current.rejected());
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ turn: 1, fresh: 1, poisoned: false, gaveUp: false });

    // Still bad from server: hides poisoned image and backs off through RETRY_MS (3s, 8s) then gives up
    act(() => result.current.rejected());
    expect(result.current).toMatchObject({ turn: 1, fresh: 1, poisoned: true, gaveUp: false });
    await pass(3_000);
    expect(result.current).toMatchObject({ turn: 2, fresh: 2, poisoned: false, gaveUp: false });

    act(() => result.current.rejected());
    expect(result.current).toMatchObject({ turn: 2, fresh: 2, poisoned: true, gaveUp: false });
    await pass(8_000);
    expect(result.current).toMatchObject({ turn: 3, fresh: 3, poisoned: false, gaveUp: false });

    act(() => result.current.rejected());
    expect(result.current).toMatchObject({ turn: 3, fresh: 3, poisoned: true, gaveUp: true });
    expect(isShowing(URI)).toBe(false);

    // Tapping clears poisoned & gaveUp and tries a new fresh turn
    act(() => result.current.tapped());
    expect(result.current).toMatchObject({ turn: 4, fresh: 4, poisoned: false, gaveUp: false });
  });

  it('nothing goes on after the page left the screen', async () => {
    const { result, unmount, onFailed } = start();
    act(() => result.current.heard());
    expect(isShowing(URI)).toBe(true);
    unmount();
    await pass(60_000);
    expect(onFailed).not.toHaveBeenCalled();
    expect(isShowing(URI)).toBe(false);
  });
});
