import { Image } from 'expo-image';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AHEAD_LIMIT_MS, arriving, fetchAhead, forgetLoads, isShowing, showing } from './pictureLoads';
import { PrefetchLine } from './prefetchLine';

const src = (n: number) => ({ uri: `http://s/${n}` });
const asked = () => vi.mocked(Image.prefetch).mock.calls.map(([u]) => Number(String(u).split('/').pop()));
let answer: Record<string, (ok: boolean) => void> = {};
const settle = async (n: number, ok = true) => {
  answer[src(n).uri](ok);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  forgetLoads();
  answer = {};
  vi.mocked(Image.prefetch).mockImplementation((u) => new Promise((r) => (answer[String(u)] = r)));
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(Image.prefetch).mockImplementation(async () => true);
});

describe('PrefetchLine', () => {
  const make = () => {
    const arrived: string[] = [];
    const settled = vi.fn();
    const line = new PrefetchLine();
    line.listen((u) => arrived.push(u), settled);
    return { line, arrived, settled };
  };

  it('fetches three at a time in order, and only what arrived counts as here', async () => {
    const { line, arrived } = make();
    expect(line.want([1, 2, 3, 4, 5].map(src))).toBe(3);
    expect(asked()).toEqual([1, 2, 3]);
    expect(arrived).toEqual([]);
    await settle(2);
    expect(arrived).toEqual([src(2).uri]);
    expect(asked()).toEqual([1, 2, 3, 4]);
  });

  it('a new plan replaces what waited, and asks for nothing twice', async () => {
    const { line } = make();
    line.want([1, 2, 3, 4, 5].map(src));
    line.want([2, 3, 8].map(src));
    await settle(1);
    expect(asked()).toEqual([1, 2, 3, 8]);
  });

  it('a picture that failed is tried again after 1, 3 and 8 seconds, then not until the connection is back', async () => {
    const { line, arrived } = make();
    for (const wait of [1_000, 3_000, 8_000]) {
      line.want([src(1)]);
      await settle(1, false);
      expect(line.state(src(1).uri)).toBe('resting');
      expect(line.nextTry()).toBe(wait);
      await vi.advanceTimersByTimeAsync(wait);
      expect(line.state(src(1).uri)).toBe('free');
    }
    line.want([src(1)]);
    await settle(1, false);
    expect(line.state(src(1).uri)).toBe('failed');
    expect(line.nextTry()).toBeNull();
    line.revive();
    expect(line.state(src(1).uri)).toBe('free');
    line.forgive();
    line.want([src(1)]);
    await settle(1);
    expect(arrived).toEqual([src(1).uri]);
  });

  it('pictures that hang are replaced, but never fill every place Android has', async () => {
    const { line } = make();
    line.want([1, 2, 3].map(src));
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS);
    line.want([4, 5, 6].map(src));
    expect(asked()).toEqual([1, 2, 3, 4]);
    await settle(1); // let go of after all: its place is free
    line.want([5, 6].map(src));
    expect(asked()).toEqual([1, 2, 3, 4, 5]);
  });

  it('starts nothing once the reader is left', async () => {
    const { line, settled } = make();
    line.want([1, 2, 3, 4].map(src));
    line.stop();
    await settle(1);
    expect(asked()).toEqual([1, 2, 3]);
    expect(settled).not.toHaveBeenCalled();
  });
});

describe('pictures on their way', () => {
  it('one fetch however many ask, known until it arrives', async () => {
    const a = fetchAhead(src(1));
    expect(fetchAhead(src(1))).toBe(a);
    expect(arriving(src(1).uri)).toBe(a);
    await settle(1);
    expect(await a).toBe(true);
    expect(arriving(src(1).uri)).toBeNull();
  });

  it('on Android a fetch after one that failed is a request of its own', async () => {
    Platform.OS = 'android';
    void fetchAhead(src(1));
    await settle(1, false);
    void fetchAhead(src(1));
    const headers = vi.mocked(Image.prefetch).mock.calls.map(([, o]) => (o as unknown as { headers: object }).headers);
    expect(headers).toEqual([{ Purpose: 'prefetch' }, { Purpose: 'prefetch', 'X-MR-Try': '1' }]);
    Platform.OS = 'ios';
  });

  it('knows what the screen loads itself, until every page let go', () => {
    const one = showing('u');
    const two = showing('u');
    one();
    one();
    expect(isShowing('u')).toBe(true);
    two();
    expect(isShowing('u')).toBe(false);
  });
});
