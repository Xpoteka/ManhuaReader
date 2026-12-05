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
