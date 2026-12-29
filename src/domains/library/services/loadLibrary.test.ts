import { describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { cached, keep, load, markOf, openOwner, restore } from '@/shared/api/cache';
import { Kept } from '@/shared/api/kept';
import type { KeptDisk } from '@/shared/api/keptDisk';
import type { SeriesCard } from '@/domains/series/model/types';
import { loadLibrary } from './loadLibrary';

const KEY = 'library-adult-off';
const answers = (...list: unknown[]) => {
  const librarySlim = vi.fn(async (_since: string | null) => list.shift());
  return { client: { librarySlim } as unknown as Client, librarySlim };
};
const get = (c: Client) => load(c, KEY, () => loadLibrary(c, KEY));
const slim = (id: number, over = {}) => ({ id, title: `S${id}`, chapters: 5, read: 2, genres: [0], ...over });

describe('the library list', () => {
  it('fills in what was left out', async () => {
    const { client } = answers({ version: 'a', since: null, names: ['Action', 'Magic'], series: [slim(1, { tags: [1], released_chapter: 'Chapter 5', next: { id: 9, number: 3, label: 'Chapter 3' } })] });
    expect(await get(client)).toEqual([
      expect.objectContaining({ id: 1, unread: 3, genres: ['Action'], tags: ['Magic'], adult: false, in_library: false, arrived_chapter: 'Chapter 5', poster: null, cover: '/api/series/1/cover' }),
    ]);
    expect(cached<SeriesCard[]>(client, KEY)!.data[0].next).toEqual({ id: 9, number: 3, label: 'Chapter 3', title: null, volume: null, progress: null });
  });

  it('asks for what changed only, and leaves the rest as it was', async () => {
    const { client, librarySlim } = answers(
      { version: 'a', since: null, names: ['Action'], series: [slim(1), slim(2), slim(3)] },
      { version: 'b', since: 'a', names: ['Drama'], series: [slim(2, { read: 3 }), slim(4)], gone: [1], order: [4, 2, 3] },
      { version: 'b', since: 'b', names: [], series: [] },
    );
    const first = await get(client);
    const second = await get(client);
    expect(librarySlim).toHaveBeenLastCalledWith('a');
    expect(second.map((s) => s.id)).toEqual([4, 2, 3]);
    expect(second[1]).toMatchObject({ unread: 2, genres: ['Drama'] });
    expect(second[2]).toBe(first[2]);
    expect(await get(client)).toBe(second);
    expect(librarySlim).toHaveBeenLastCalledWith('b');
  });

  it('takes the whole list when the difference no longer fits what is here', async () => {
    const { client, librarySlim } = answers({ version: 'a', since: null, names: ['A'], series: [slim(1)] });
    await get(client);
    librarySlim.mockImplementationOnce(async () => {
      keep(client, KEY, [], undefined); // (another load came in between)
      const m = cached<SeriesCard[]>(client, KEY)!;
      expect(m.data).toEqual([]);
      return { version: 'c', since: 'old', names: [], series: [] };
    });
    librarySlim.mockImplementationOnce(async () => ({ version: 'c', since: null, names: ['A'], series: [slim(7)] }));
    expect((await get(client)).map((s) => s.id)).toEqual([7]);
    expect(librarySlim).toHaveBeenLastCalledWith(null);
  });

  it('a server before 1.46.0 sends the list itself, each time', async () => {
    const { client, librarySlim } = answers([{ id: 1 }], [{ id: 2 }]);
    expect(await get(client)).toEqual([{ id: 1 }]);
    expect(await get(client)).toEqual([{ id: 2 }]);
    expect(librarySlim).toHaveBeenLastCalledWith(null);
  });

  it('knows its version again after a start', async () => {
    const files = new Map<string, string>();
    const disk: KeptDisk = {
      folders: async () => ['v1-x'],
      list: async () => [...files].map(([name, t]) => ({ name, size: t.length, at: 1 })),
      read: async (_f, n) => files.get(n) ?? null,
      write: async (_f, n, t) => void files.set(n, t),
      remove: async (_f, n) => void files.delete(n),
      drop: async () => files.clear(),
    };
    const { client } = answers({ version: 'a', since: null, names: ['A'], series: [slim(1)] });
    const kept = new Kept('v1-x', disk);
    openOwner(client, kept);
    await get(client);
    await kept.flush();
    const next = answers({ version: 'a', since: 'a', names: [], series: [] });
    openOwner(next.client, new Kept('v1-x', disk));
    await restore(next.client, KEY);
    expect(markOf(next.client, KEY)).toBe('a');
    expect((await get(next.client)).map((s) => s.id)).toEqual([1]);
    expect(next.librarySlim).toHaveBeenCalledTimes(1);
  });
});
