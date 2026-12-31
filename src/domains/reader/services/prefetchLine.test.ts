import { Image } from 'expo-image';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AHEAD_LIMIT_MS, anyShowing, arriving, fetchAhead, forgetLoads, isShowing, showing, subscribeShowing } from './pictureLoads';
import { HUNG_FORGET_MS, PrefetchLine } from './prefetchLine';

const src = (n: number) => ({ uri: `http://s/${n}` });
const asked = () => vi.mocked(Image.prefetch).mock.calls.map(([u]) => Number(String(u).split('/').pop()));
let answer: Record<string, (ok: boolean) => void> = {};
const settle = async (n: number, ok = true) => {
  answer[src(n).uri](ok);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  Platform.OS = 'ios';
  forgetLoads();
  answer = {};
  vi.mocked(Image.prefetch).mockImplementation((u) => new Promise((r) => (answer[String(u)] = r)));
});
afterEach(() => {
  Platform.OS = 'ios';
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

  it('on Android fetches one at a time by default, and supports an explicit parallel limit', async () => {
    Platform.OS = 'android';
    const { line } = make();
    expect(line.want([1, 2, 3].map(src))).toBe(1);
    expect(asked()).toEqual([1]);
    await settle(1);
    expect(asked()).toEqual([1, 2]);
    await settle(2);
    expect(asked()).toEqual([1, 2, 3]);

    vi.mocked(Image.prefetch).mockClear();
    const custom = new PrefetchLine(2);
    expect(custom.want([4, 5, 6].map(src))).toBe(2);
    expect(asked()).toEqual([4, 5]);
  });

  it('holds queued work while paused and resumes immediately when unpaused', async () => {
    Platform.OS = 'android';
    const { line } = make();
    line.setPaused(true);
    expect(line.want([1, 2, 3].map(src))).toBe(0);
    expect(asked()).toEqual([]);

    // Unpausing starts the held queue right away (1 at a time on Android)
    expect(line.setPaused(false)).toBe(1);
    expect(asked()).toEqual([1]);

    // Pausing mid-flight stops the completion callback from launching the next item
    line.setPaused(true);
    await settle(1);
    expect(asked()).toEqual([1]);

    // Unpausing again launches item 2
    expect(line.setPaused(false)).toBe(1);
    expect(asked()).toEqual([1, 2]);
  });

  it('resets hung slots in forgive() and ignores late pre-reconnect settlements', async () => {
    const { line } = make();
    line.want([1, 2, 3].map(src));
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // hung = 3
    line.want([4, 5, 6].map(src)); // asks 4 (busy=1, hung=3 -> MOST=4)
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // hung = 4 === MOST (blocked)
    expect(line.want([5, 6].map(src))).toBe(0);
    expect(asked()).toEqual([1, 2, 3, 4]);

    // Connection returns: forgive() clears hung count and unblocks immediately
    line.forgive();
    expect(line.want([5, 6, 7].map(src))).toBe(3);
    expect(asked()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // Hang the new epoch's 3 items, then settle all 4 old pre-reconnect items:
    // old settlements must NOT decrement the new epoch's hung count (still 3 -> only 1 slot left up to MOST=4)
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // new epoch hung = 3
    await settle(1);
    await settle(2);
    await settle(3);
    await settle(4);
    expect(line.want([8, 9, 10].map(src))).toBe(1);
    expect(asked()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('decays hung slots after HUNG_FORGET_MS even without forgive(), and ignores late settle after decay', async () => {
    const { line } = make();
    line.want([1, 2, 3].map(src));
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // t=30s: 1,2,3 hang (hung=3)
    line.want([4, 5, 6].map(src)); // starts 4, queues 5,6
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // t=60s: 4 hangs (hung=4 === MOST)
    expect(asked()).toEqual([1, 2, 3, 4]);

    // At t=90s (30s + HUNG_FORGET_MS = 60s), slots 1,2,3 decay -> hung drops to 1 -> queued 5 & 6 start!
    await vi.advanceTimersByTimeAsync(HUNG_FORGET_MS - AHEAD_LIMIT_MS);
    expect(asked()).toEqual([1, 2, 3, 4, 5, 6]);

    // Settling already-decayed 1,2,3 after decay must not decrement hung below 0 or affect remaining hung slot 4
    await settle(1);
    await settle(2);
    await settle(3);
    await settle(5);
    await settle(6);
    // Slot 4 is still hung (hung=1, decays at t=120s), so at most 3 more can run in parallel (3+1=4)
    expect(line.want([7, 8, 9].map(src))).toBe(3);
    await vi.advanceTimersByTimeAsync(AHEAD_LIMIT_MS); // t=120s: 7,8,9 hang (hung=3) while 4 decays (hung=0+3=3)
    expect(line.want([10, 11].map(src))).toBe(1); // 1+3=4 === MOST (proves hung stayed accurate, never negative)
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

  it('notifies subscribeShowing only when anyShowing() transitions between empty and non-empty', () => {
    const seen: boolean[] = [];
    const unsub = subscribeShowing((now) => seen.push(now));
    expect(anyShowing()).toBe(false);

    const a = showing('u1');
    const b = showing('u2');
    expect(seen).toEqual([true]);

    a();
    expect(anyShowing()).toBe(true);
    expect(seen).toEqual([true]);

    b();
    expect(anyShowing()).toBe(false);
    expect(seen).toEqual([true, false]);

    unsub();
    const c = showing('u3');
    c();
    expect(seen).toEqual([true, false]);
  });
});
