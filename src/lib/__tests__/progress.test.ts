import type { Client } from '../api';
import { ProgressSaver } from '../progress';

function setup(fail: (id: number) => number | null = () => null) {
  const saved: [number, number, number | null, boolean | undefined][] = [];
  const client = {
    saveProgress: jest.fn(async (id: number, page: number, pages: number | null, completed?: boolean) => {
      const status = fail(id);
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
  return { saver: new ProgressSaver(client, 1000, storage), saved, client, stored: () => stored };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('saves the latest page once after the delay', async () => {
  const { saver, saved } = setup();
  saver.record(1, 0, 10);
  saver.record(1, 1, 10);
  saver.record(1, 2, 10);
  expect(saved).toEqual([]);
  await jest.advanceTimersByTimeAsync(1000);
  expect(saved).toEqual([[1, 2, 10, undefined]]);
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
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('@react-native-async-storage/async-storage');
  const AsyncStorage = mod.default ?? mod;
  const { PENDING_KEY, PENDING_OWNER_KEY, switchPendingOwner } = jest.requireActual('../progress');
  const pending = async () => JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) ?? 'null');

  beforeEach(async () => {
    jest.useRealTimers();
    await AsyncStorage.clear();
  });

  test("keeps another account's unsent progress aside, and gives it back", async () => {
    // from before 0.3.0: no owner yet, so the first account to sign in keeps what waits
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ 1: { page: 3, pages: 9, at: 1 } }));
    await switchPendingOwner('http://nas:8787|alice');
    expect(await pending()).toEqual({ 1: { page: 3, pages: 9, at: 1 } });
    expect(JSON.parse(await AsyncStorage.getItem(PENDING_OWNER_KEY))).toBe('http://nas:8787|alice');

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
