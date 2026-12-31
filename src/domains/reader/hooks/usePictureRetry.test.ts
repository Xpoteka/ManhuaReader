// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { Image } from 'expo-image';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STALL_MS } from '../model/pictureRetry';
import { fetchAhead, forgetLoads, isShowing } from '../services/pictureLoads';
import { ARRIVING_MS, usePictureRetry } from './usePictureRetry';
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
  it('asks again after 1, 3 and 8 seconds, then waits for a tap', async () => {
    const { result } = start();
    let turn = 0;
    for (const wait of [1_000, 3_000, 8_000]) {
      act(() => result.current.failed());
      await pass(wait - 1);
      expect(result.current.turn).toBe(turn);
      await pass(1);
      expect(result.current.turn).toBe(++turn);
      expect(result.current.gaveUp).toBe(false);
    }
    act(() => result.current.failed());
    expect(result.current.gaveUp).toBe(true);
    await pass(60_000);
    expect(result.current.turn).toBe(3);
    act(() => result.current.tapped());
    expect(result.current).toMatchObject({ turn: 4, gaveUp: false });
  });

  it('a request that says nothing for 15 seconds counts as failed, one that moves does not', async () => {
    const { result, onFailed } = start();
    act(() => result.current.heard());
    await pass(STALL_MS - 1);
    act(() => result.current.heard()); // bytes came
    await pass(STALL_MS - 1);
    expect(onFailed).not.toHaveBeenCalled();
    await pass(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(result.current.turn).toBe(1);
  });

  it('and so does one whose start was never reported', async () => {
    const { result, onFailed } = start();
    await pass(STALL_MS + 1_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(result.current.turn).toBe(1);
    await pass(STALL_MS); // the new request hangs as well
    expect(onFailed).toHaveBeenCalledTimes(2);
  });

  it('a picture that arrived is left alone', async () => {
    const { result } = start();
    act(() => result.current.heard());
    act(() => result.current.loaded());
    await pass(60_000);
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current.turn).toBe(0);
    expect(isShowing(URI)).toBe(false);
  });

  it('the connection coming back asks at once, given up or not', async () => {
    const { result } = start();
    act(() => result.current.failed());
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current.turn).toBe(1);
    for (const wait of [1_000, 3_000, 8_000, 0]) {
      act(() => result.current.failed());
      await pass(wait);
    }
    expect(result.current.gaveUp).toBe(true);
    act(() => (setNetworkForTest({ online: false }), setNetworkForTest({ online: true })));
    expect(result.current).toMatchObject({ turn: 5, gaveUp: false });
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

  it('on Android waits for the same picture being fetched ahead, but not for long', async () => {
    Platform.OS = 'android';
    let arrive!: (ok: boolean) => void;
    vi.mocked(Image.prefetch).mockImplementationOnce(() => new Promise((r) => (arrive = r)));
    void fetchAhead({ uri: URI });
    const quick = start();
    const slow = start();
    expect(quick.result.current.waiting).toBe(true);
    await pass(ARRIVING_MS - 1);
    expect(slow.result.current.waiting).toBe(true);
    await pass(1);
    expect(slow.result.current.waiting).toBe(false);

    const third = start();
    expect(third.result.current.waiting).toBe(true);
    arrive(true);
    await pass(0);
    expect(third.result.current.waiting).toBe(false);
    expect(start().result.current.waiting).toBe(false);
  });
});
