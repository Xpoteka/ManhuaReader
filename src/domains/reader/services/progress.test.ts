import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Client } from '@/shared/api/client';
import { resetConnection, setNetworkForTest } from '@/shared/lib/connection';
import { PENDING_KEY, PENDING_OWNER_KEY, switchPendingOwner } from '@/shared/session/pendingProgress';

import { LOCAL_CHECKPOINT_MS, ProgressSaver, type SyncMode, WIFI_HEARTBEAT_MS } from './progress';

function setup(fail: (id: number) => number | null | 'hang' = () => null, delay: number | null = 1000, mode: SyncMode = 'auto') {
  const saved: [number, number, number | null, boolean | undefined][] = [];
  const client = {
    saveProgress: vi.fn(async (id: number, page: number, pages: number | null, completed?: boolean) => {
      const status = fail(id);
      if (status === 'hang') return new Promise(() => {});
      if (status !== null) throw Object.assign(new Error('x'), { status });
      saved.push([id, page, pages, completed]);
      return { page, pages, completed: !!completed, updated_at: null };
    }),
  } as unknown as Client;
  let stored: Record<string, unknown> = {};
  const storage = {
    load: async () => stored as never,
    save: async (p: Record<string, unknown>) => {
      stored = p;
    },
  };
  return { saver: new ProgressSaver(client, delay, storage, mode), saved, client, stored: () => stored, put: (id: string, p: unknown) => (stored = { ...stored, [id]: p }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetConnection();
});
afterEach(() => vi.useRealTimers());

test('saves the latest page once after the explicit delay', async () => {
  const { saver, saved } = setup();
  saver.record(1, 0, 10);
  saver.record(1, 1, 10);
  saver.record(1, 2, 10);
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(saved).toEqual([[1, 2, 10, undefined]]);
});

test('on native Wi-Fi, persists locally after 2 s and coalesces network heartbeat to 60 s', async () => {
  const { saver, saved, stored } = setup(undefined, null, 'wifi');
  saver.record(1, 2, 10);
  await vi.advanceTimersByTimeAsync(LOCAL_CHECKPOINT_MS);
  expect(stored()).toHaveProperty('1');
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(WIFI_HEARTBEAT_MS - LOCAL_CHECKPOINT_MS - 1);
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(saved).toEqual([[1, 2, 10, undefined]]);
});

test('on cellular or offline chapters, never wakes the radio periodically; piggybacks on bursts or chapter finish', async () => {
  setNetworkForTest({ cellular: true, online: true });
  const { saver, saved, stored } = setup(undefined, null, 'auto');
  saver.record(1, 2, 10);
  await vi.advanceTimersByTimeAsync(120_000);
  // Persisted safely on device, zero periodic cellular wakes
  expect(stored()).toHaveProperty('1');
  expect(saved).toEqual([]);

  // Piggyback onto an active network burst
  saver.flushIfPending();
  await vi.advanceTimersByTimeAsync(10);
  expect(saved).toEqual([[1, 2, 10, undefined]]);

  // Completing a chapter flushes promptly even on cellular
  saver.record(1, 9, 10, true, 1);
  await vi.advanceTimersByTimeAsync(300);
  expect(saved).toEqual([
    [1, 2, 10, undefined],
    [1, 9, 10, true],
  ]);

  // Reading an offline chapter suppresses periodic sync even on Wi-Fi
  setNetworkForTest({ cellular: false, online: true });
  const off = setup(undefined, null, 'auto');
  off.saver.setOffline(true);
  off.saver.record(2, 3, 10);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(off.saved).toEqual([]);
  expect(off.stored()).toHaveProperty('2');
});

test('flushWithin stops waiting for a server that does not answer, and the save stays queued', async () => {
  let hang = true;
  const { saver, saved, stored } = setup(() => (hang ? 'hang' : null));
  saver.record(4, 7, 9);
  let done = false;
  void saver.flushWithin(2000).then(() => (done = true));
  await vi.advanceTimersByTimeAsync(1999);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toBe(true);
  expect(stored()).toHaveProperty('4');
  // a later reader sends it
  hang = false;
  const later = new ProgressSaver(
    { saveProgress: vi.fn(async (id: number, page: number) => void saved.push([id, page, 9, undefined])) } as unknown as Client,
    1000,
    { load: async () => stored() as never, save: async () => {} },
  );
  await later.flush();
  expect(saved).toEqual([[4, 7, 9, undefined]]);
});

test('flushWithin returns as soon as the save is done', async () => {
  const { saver, saved } = setup();
  saver.record(1, 1, 2);
  await saver.flushWithin(2000);
  expect(saved).toEqual([[1, 1, 2, undefined]]);
});

test('what another saver stored meanwhile is kept', async () => {
  let other: (() => void) | null = null;
  const { saver, saved, stored, put } = setup(() => {
    other?.();
    return null;
  });
  other = () => put('9', { page: 1, pages: 2, at: 1 });
  saver.record(1, 1, 2);
  await saver.flush();
  expect(saved).toEqual([[1, 1, 2, undefined]]);
  expect(Object.keys(stored())).toEqual(['9']);
});

test('the place within the page goes along, rounded', async () => {
  const { saver, client } = setup();
  saver.record(1, 2, 10, undefined, 0.123456);
  await saver.flush();
  expect(client.saveProgress).toHaveBeenCalledWith(1, 2, 10, undefined, 0.1235);
});

test('flush sends right away, several chapters', async () => {
  const { saver, saved } = setup();
  saver.record(1, 4, 5);
  saver.record(2, 0, 7, true);
  await saver.flush();
  expect(saved).toEqual([
    [1, 4, 5, undefined],
    [2, 0, 7, true],
  ]);
});

test('offline saves wait and go out with the next flush', async () => {
  let offline = true;
  const { saver, saved, stored } = setup(() => (offline ? 0 : null));
  saver.record(3, 6, 9);
  await saver.flush();
  expect(saved).toEqual([]);
  expect(stored()).toHaveProperty('3');
  offline = false;
  await saver.flush();
  expect(saved).toEqual([[3, 6, 9, undefined]]);
  expect(stored()).toEqual({});
});

test('chapters that are gone are dropped', async () => {
  const { saver, stored } = setup(() => 404);
  saver.record(8, 1, 2);
  await saver.flush();
  expect(stored()).toEqual({});
});

test('a completed mark survives a later page change before the save', async () => {
  const { saver, saved } = setup();
  saver.record(1, 9, 10, true);
  saver.record(1, 3, 10);
  await saver.flush();
  expect(saved).toEqual([[1, 3, 10, true]]);
});

describe('switchPendingOwner', () => {
  const pending = async () => JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) ?? 'null');

  beforeEach(async () => {
    vi.useRealTimers();
    await AsyncStorage.clear();
  });

  test("keeps another account's unsent progress aside, and gives it back", async () => {
    // from before 0.3.0: no owner yet, so the first account to sign in keeps what waits
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ 1: { page: 3, pages: 9, at: 1 } }));
    await switchPendingOwner('http://nas:8787|alice');
    expect(await pending()).toEqual({ 1: { page: 3, pages: 9, at: 1 } });
    expect(JSON.parse((await AsyncStorage.getItem(PENDING_OWNER_KEY)) ?? 'null')).toBe('http://nas:8787|alice');

    await switchPendingOwner('http://nas:8787|bob'); // Bob must not send Alice's pages
    expect(await pending()).toBeNull();
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ 2: { page: 1, pages: 4, at: 2 } }));

    await switchPendingOwner('http://nas:8787|alice');
    expect(await pending()).toEqual({ 1: { page: 3, pages: 9, at: 1 } });
    await switchPendingOwner('http://nas:8787|alice'); // same account again: nothing moves
    expect(await pending()).toEqual({ 1: { page: 3, pages: 9, at: 1 } });

    await switchPendingOwner('http://nas:8787|bob');
    expect(await pending()).toEqual({ 2: { page: 1, pages: 4, at: 2 } });
  });
});
