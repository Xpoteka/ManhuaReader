import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Client } from '@/shared/api/client';
import { fetchPicturesAhead, forgetAhead, MAX_CONCURRENT, PREFETCH_TIMEOUT_MS, setAheadPicturesPaused } from './aheadPictures';

const { prefetch, slow, platform } = vi.hoisted(() => ({
  prefetch: vi.fn<(uri: string | string[], options?: unknown) => Promise<boolean>>(async () => true),
  slow: { lite: false },
  platform: { OS: 'android' },
}));
vi.mock('expo-image', () => ({ Image: { prefetch } }));
vi.mock('./connection', () => ({ lite: () => slow.lite }));
vi.mock('react-native', () => ({ Platform: platform, PixelRatio: { get: () => 2 } }));

const client = new Client('http://nas', 'tok');
const cover = (n: number) => `/api/series/${n}/cover`;
const keyOf = (n: number) => client.picture(cover(n), 'm').cacheKey;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  prefetch.mockReset();
  prefetch.mockImplementation(async () => true);
  forgetAhead();
  slow.lite = false;
  platform.OS = 'android';
});

describe('covers fetched ahead', () => {
  it('are the ones the list will show, under the same key, once', () => {
    fetchPicturesAhead(client, [cover(1), null, cover(1)], 112);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith(keyOf(1), { cachePolicy: 'disk', headers: { Authorization: 'Bearer tok' } });
    fetchPicturesAhead(client, [cover(1)], 112);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('on the web go by the address the picture has there', () => {
    platform.OS = 'web';
    fetchPicturesAhead(client, [cover(1)], 112);
    expect(prefetch).toHaveBeenCalledWith(client.picture(cover(1), 'm').uri, 'disk');
  });

  it('cost nothing on mobile data', () => {
    slow.lite = true;
    fetchPicturesAhead(client, [cover(1)], 112);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it('bounds concurrent cover prefetches and drains the queue as earlier ones settle', async () => {
    const resolvers = new Map<string, (ok: boolean) => void>();
    prefetch.mockImplementation((uri) => new Promise<boolean>((r) => resolvers.set(String(uri), r)));

    fetchPicturesAhead(client, [1, 2, 3, 4, 5, 6].map(cover), 112);
    expect(prefetch).toHaveBeenCalledTimes(MAX_CONCURRENT);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([keyOf(1), keyOf(2), keyOf(3)]);

    resolvers.get(keyOf(1))!(true);
    await flush();
    expect(prefetch).toHaveBeenCalledTimes(MAX_CONCURRENT + 1);
    expect(prefetch.mock.calls[3][0]).toBe(keyOf(4));

    resolvers.get(keyOf(2))!(true);
    resolvers.get(keyOf(3))!(true);
    await flush();
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 5, 6].map(keyOf));
  });

  it('drops stale queued covers when a newer scroll batch arrives without marking dropped covers as asked', async () => {
    const resolvers = new Map<string, (ok: boolean) => void>();
    prefetch.mockImplementation((uri) => new Promise<boolean>((r) => resolvers.set(String(uri), r)));

    fetchPicturesAhead(client, [1, 2, 3, 4, 5].map(cover), 112);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([keyOf(1), keyOf(2), keyOf(3)]);

    // User flings far down: queued 4 & 5 are replaced by 10 & 11
    fetchPicturesAhead(client, [10, 11].map(cover), 112);
    resolvers.get(keyOf(1))!(true);
    resolvers.get(keyOf(2))!(true);
    resolvers.get(keyOf(3))!(true);
    await flush();

    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 10, 11].map(keyOf));

    // Finish 10 & 11, then scroll back to 4 & 5: because they were dropped before dispatch, they can be prefetched now
    resolvers.get(keyOf(10))!(true);
    resolvers.get(keyOf(11))!(true);
    await flush();
    fetchPicturesAhead(client, [4, 5].map(cover), 112);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 10, 11, 4, 5].map(keyOf));
  });

  it('clears pending queue and ignores requests while paused, then resumes accepting when unpaused', async () => {
    const resolvers = new Map<string, (ok: boolean) => void>();
    prefetch.mockImplementation((uri) => new Promise<boolean>((r) => resolvers.set(String(uri), r)));

    fetchPicturesAhead(client, [1, 2, 3, 4, 5].map(cover), 112);
    expect(prefetch).toHaveBeenCalledTimes(3);

    setAheadPicturesPaused(true);
    // Requests arriving while paused are ignored and not marked as asked
    fetchPicturesAhead(client, [6].map(cover), 112);
    // In-flight items finishing while paused do not start dropped items 4 & 5
    resolvers.get(keyOf(1))!(true);
    resolvers.get(keyOf(2))!(true);
    resolvers.get(keyOf(3))!(true);
    await flush();
    expect(prefetch).toHaveBeenCalledTimes(3);

    // Unpause: dropped 4 & ignored 6 can now be prefetched
    setAheadPicturesPaused(false);
    fetchPicturesAhead(client, [4, 6].map(cover), 112);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 6].map(keyOf));
  });
});

describe('covers fetched ahead timeouts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    forgetAhead();
    vi.useRealTimers();
  });

  it('releases 3 hung prefetch slots after PREFETCH_TIMEOUT_MS so queued covers proceed and ignores late settlements', async () => {
    expect(PREFETCH_TIMEOUT_MS).toBe(15_000);
    const resolvers = new Map<string, (ok: boolean) => void>();
    prefetch.mockImplementation((uri) => new Promise<boolean>((r) => resolvers.set(String(uri), r)));

    fetchPicturesAhead(client, [1, 2, 3, 4, 5].map(cover), 112);
    expect(prefetch).toHaveBeenCalledTimes(MAX_CONCURRENT);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3].map(keyOf));

    // Not yet timed out right before PREFETCH_TIMEOUT_MS
    await vi.advanceTimersByTimeAsync(PREFETCH_TIMEOUT_MS - 1);
    expect(prefetch).toHaveBeenCalledTimes(MAX_CONCURRENT);

    // At PREFETCH_TIMEOUT_MS, all 3 hung slots release and queued covers 4 & 5 start
    await vi.advanceTimersByTimeAsync(1);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 5].map(keyOf));

    // Late settlements of the timed-out promises must NOT double-decrement active slots
    resolvers.get(keyOf(1))!(true);
    resolvers.get(keyOf(2))!(false);
    resolvers.get(keyOf(3))!(true);
    await vi.advanceTimersByTimeAsync(0);

    // Covers 4 & 5 still hold 2 active slots, so only 1 more cover (6) can start immediately
    fetchPicturesAhead(client, [6, 7, 8].map(cover), 112);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 5, 6].map(keyOf));

    // Settling 4, 5, 6 drains 7 & 8 and leaves zero pending timers
    resolvers.get(keyOf(4))!(true);
    resolvers.get(keyOf(5))!(true);
    resolvers.get(keyOf(6))!(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(keyOf));

    resolvers.get(keyOf(7))!(true);
    resolvers.get(keyOf(8))!(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears active timeout timers on forgetAhead() so earlier hung fetches never fire later', async () => {
    const resolvers = new Map<string, (ok: boolean) => void>();
    prefetch.mockImplementation((uri) => new Promise<boolean>((r) => resolvers.set(String(uri), r)));

    fetchPicturesAhead(client, [1, 2, 3].map(cover), 112);
    expect(vi.getTimerCount()).toBe(3);

    forgetAhead();
    expect(vi.getTimerCount()).toBe(0);

    // Late settlements from the forgotten epoch do not affect the new run
    fetchPicturesAhead(client, [10, 11, 12, 13].map(cover), 112);
    expect(prefetch.mock.calls.slice(3).map(([u]) => u)).toEqual([10, 11, 12].map(keyOf));
    resolvers.get(keyOf(1))!(true);
    resolvers.get(keyOf(2))!(true);
    resolvers.get(keyOf(3))!(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(prefetch.mock.calls.slice(3).map(([u]) => u)).toEqual([10, 11, 12].map(keyOf));
  });

  it('releases timed-out slots while paused without pumping until resumed', async () => {
    prefetch.mockImplementation(() => new Promise<boolean>(() => {}));

    fetchPicturesAhead(client, [1, 2, 3, 4].map(cover), 112);
    expect(prefetch).toHaveBeenCalledTimes(3);

    setAheadPicturesPaused(true);
    await vi.advanceTimersByTimeAsync(PREFETCH_TIMEOUT_MS);
    expect(prefetch).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);

    setAheadPicturesPaused(false);
    fetchPicturesAhead(client, [4, 5, 6].map(cover), 112);
    expect(prefetch.mock.calls.map(([u]) => u)).toEqual([1, 2, 3, 4, 5, 6].map(keyOf));
  });
});
