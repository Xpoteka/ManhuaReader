import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { KeptPlace } from '../model/place';
import { mutationsSettled } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { resetConnection, setNetworkForTest } from '@/shared/lib/connection';
import { PENDING_KEY, PENDING_OWNER_KEY, switchPendingOwner } from '@/shared/session/pendingProgress';

import { KEPT_SENT, LOCAL_SAVE_MS, MAX_WAIT_MS, ProgressSaver, SETTLE_MS } from './progress';

type Saved = [number, number, number | null, boolean | undefined];

function setup(answer: (id: number, page: number) => number | null | Promise<unknown> = () => null, stored: Record<string, KeptPlace> = {}) {
  const saved: Saved[] = [];
  const client = {
    saveProgress: vi.fn(async (id: number, page: number, pages: number | null, completed?: boolean) => {
      const a = answer(id, page);
      if (typeof a === 'number') throw Object.assign(new Error('x'), { status: a });
      await a;
      saved.push([id, page, pages, completed]);
    }),
  } as unknown as Client;
  const disk = { now: stored };
  const storage = {
    load: async () => structuredClone(disk.now),
    save: async (p: Record<string, KeptPlace>) => void (disk.now = structuredClone(p)),
  };
  return { saver: new ProgressSaver(client, storage), saved, client, disk, storage };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetConnection();
});
afterEach(() => vi.useRealTimers());

test('on Wi-Fi a place is on the device and on the server within half a second', async () => {
  const { saver, saved, disk } = setup();
  saver.record(1, 0, 10);
  saver.record(1, 2, 10);
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(Math.max(LOCAL_SAVE_MS, SETTLE_MS));
  expect(saved).toEqual([[1, 2, 10, undefined]]);
  expect(disk.now['1']).toMatchObject({ page: 2, sent: true });
  expect(Math.max(LOCAL_SAVE_MS, SETTLE_MS)).toBeLessThan(500);
});

test('while the reader keeps moving, one save every few seconds', async () => {
  const { saver, saved } = setup();
  for (let i = 0; i < 60; i++) {
    saver.record(1, i, 100);
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(saved.length).toBeGreaterThanOrEqual(1);
  expect(saved.length).toBeLessThanOrEqual(6_000 / MAX_WAIT_MS);
});

test('on mobile data the place stays on the device and rides along with a page download; a finished chapter goes at once', async () => {
  setNetworkForTest({ cellular: true });
  const { saver, saved, disk } = setup();
  saver.record(1, 2, 10);
  await vi.advanceTimersByTimeAsync(LOCAL_SAVE_MS);
  expect(disk.now['1']).toMatchObject({ page: 2 });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(saved).toEqual([]);
  saver.flushIfPending();
  await vi.advanceTimersByTimeAsync(0);
  expect(saved).toEqual([[1, 2, 10, undefined]]);
  saver.record(1, 9, 10, true, 1);
  saver.record(2, 0, 7); // scrolling on does not put it off
  await vi.advanceTimersByTimeAsync(0);
  expect(saved).toContainEqual([1, 9, 10, true]);
});

test('a save the server does not answer does not hold up another chapter', async () => {
  const { saver, saved } = setup((id) => (id === 1 ? new Promise(() => {}) : null));
  saver.record(1, 5, 9);
  void saver.flush();
  saver.record(2, 8, 9, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(saved).toEqual([[2, 8, 9, true]]);
});

test('places of one chapter arrive in order: a newer one waits for the answer to the older', async () => {
  let answer = () => {};
  const { saver, saved, client } = setup((_, page) => (page === 1 ? new Promise<void>((r) => (answer = r)) : null));
  saver.record(1, 1, 9);
  void saver.flush();
  saver.record(1, 2, 9);
  void saver.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(client.saveProgress).toHaveBeenCalledTimes(1);
  answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(saved.map((s) => s[1])).toEqual([1, 2]);
});

test('screens wait for a save on its way from the moment flush is called', async () => {
  const { saver, client } = setup();
  saver.record(1, 1, 9);
  expect(mutationsSettled(client)).toBeNull();
  const done = saver.flush();
  expect(mutationsSettled(client)).not.toBeNull();
  await done;
  expect(mutationsSettled(client)).toBeNull();
});

test('what could not be sent stays on the device, for retry and for the next session', async () => {
  let offline = true;
  const { saver, saved, disk, client, storage } = setup(() => (offline ? 0 : null));
  saver.record(3, 6, 9);
  await saver.flush();
  expect(disk.now['3'].sent).toBeUndefined();
  offline = false;
  await new ProgressSaver(client, storage).flush();
  expect(saved).toEqual([[3, 6, 9, undefined]]);
  saver.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(disk.now['3'].sent).toBe(true);
});

test('chapters that are gone are dropped', async () => {
  const { saver, disk } = setup(() => 404);
  saver.record(8, 1, 2);
  await saver.flush();
  expect(disk.now).toEqual({});
});

test('the place in the page goes along, rounded, and a finished chapter stays finished', async () => {
  const { saver, client } = setup();
  saver.record(1, 9, 10, true);
  saver.record(1, 2, 10, undefined, 0.123456);
  await saver.flush();
  expect(client.saveProgress).toHaveBeenCalledWith(1, 2, 10, true, 0.1235, expect.anything());
});

test('the last place of a chapter is still known after the app was closed, sent or not', async () => {
  const { saver, client, storage } = setup();
  saver.record(5, 7, 20, undefined, 0.5);
  await saver.flush();
  expect(await new ProgressSaver(client, storage).place(5)).toMatchObject({ page: 7, offset: 0.5, sent: true });
  expect(await saver.place(6)).toBeNull();
});

test('only the latest places the server has stay on the device; unsent ones all do', async () => {
  const old = Object.fromEntries(Array.from({ length: KEPT_SENT + 20 }, (_, i) => [String(i + 1), { page: 1, pages: 2, at: i + 1, sent: true }]));
  const { saver, disk } = setup(() => 0, { ...old, 999: { page: 1, pages: 2, at: 0 } });
  saver.record(500, 1, 2);
  await saver.flush();
  expect(Object.values(disk.now).filter((p) => p.sent)).toHaveLength(KEPT_SENT);
  expect(disk.now['1']).toBeUndefined();
  expect(disk.now['999']).toBeDefined();
});

test('recent: places until a load that began after they were sent', async () => {
  const { saver } = setup();
  const told = vi.fn();
  saver.subscribe(told);
  const before = saver.stamp();
  saver.record(1, 9, 10, true);
  expect(told).toHaveBeenCalled(); // a finished chapter shows at once
  expect(saver.recent().get(1)?.completed).toBe(true);
  await saver.flush();
  saver.confirm([1], before); // that answer was asked for before the save
  expect(saver.recent().has(1)).toBe(true);
  saver.confirm([1], saver.stamp());
  expect(saver.recent().has(1)).toBe(false);
});

test('marked unread by hand: the place kept here goes, also from the device', async () => {
  const { saver, disk } = setup();
  saver.record(1, 9, 10, true);
  await saver.flush();
  saver.forget([1]);
  await vi.advanceTimersByTimeAsync(0);
  expect(saver.recent().size).toBe(0);
  expect(disk.now).toEqual({});
});

test("another account signed in meanwhile: the old account's saver leaves its storage alone", async () => {
  vi.useRealTimers();
  await AsyncStorage.clear();
  await switchPendingOwner('nas|alice');
  const alice = new ProgressSaver(setup(() => 0).client);
  alice.record(1, 3, 9);
  await alice.flush();
  await switchPendingOwner('nas|bob');
  alice.record(1, 4, 9);
  await alice.flush();
  expect(await AsyncStorage.getItem(PENDING_KEY)).toBeNull();
  await switchPendingOwner('nas|alice');
  expect(JSON.parse((await AsyncStorage.getItem(PENDING_KEY))!)['1'].page).toBe(3);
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

test('a chapter that became another one takes its place along, the later of the two', async () => {
  const at = Date.now();
  const place = (page: number, ago: number, sent = true): KeptPlace => ({ page, pages: 8, at: at - ago, sent });
  const { saver, disk } = setup(() => null, { '1': place(3, 0), '2': place(5, 900), '12': place(1, 100), '3': place(7, 0, false), '9': place(2, 0) });
  await saver.moved([{ from: 1, to: 11 }, { from: 2, to: 12 }, { from: 3, to: 13 }, { from: 4, to: 14 }]);
  expect(Object.fromEntries(Object.entries(disk.now).map(([id, p]) => [id, p.page]))).toEqual({ '9': 2, '11': 3, '12': 1, '13': 7 });
  expect(disk.now['13'].sent).toBe(false); // the server hears of it under its new number
});
