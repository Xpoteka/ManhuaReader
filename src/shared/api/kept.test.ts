import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from './client';
import { cached, dropOwner, isFresh, keep, needsFirstLoad, openOwner, restore } from './cache';
import { folderOf, isKept, Kept, WRITE_AFTER_MS } from './kept';
import type { KeptDisk } from './keptDisk';

function memoryDisk() {
  const files = new Map<string, Map<string, { text: string; at: number }>>();
  let clock = 0;
  const disk: KeptDisk = {
    folders: async () => [...files.keys()],
    list: async (f) => [...(files.get(f) ?? [])].map(([name, v]) => ({ name, size: v.text.length, at: v.at })),
    read: async (f, n) => files.get(f)?.get(n)?.text ?? null,
    write: async (f, n, text) => {
      if (!files.has(f)) files.set(f, new Map());
      files.get(f)!.set(n, { text, at: ++clock });
    },
    remove: async (f, n) => void files.get(f)?.delete(n),
    drop: async (f) => void files.delete(f),
  };
  return { disk, files };
}

beforeEach(() => void vi.useRealTimers());

describe('Kept', () => {
  it('gives back at the next start what was kept', async () => {
    const { disk } = memoryDisk();
    const a = new Kept('v1-a', disk);
    a.write('library-adult-off', [{ id: 1 }], 50);
    await a.flush();
    expect(await new Kept('v1-a', disk).read('library-adult-off')).toMatchObject({ at: 50, data: [{ id: 1 }] });
  });

  it('keeps the screens a reader comes back to, not everything', () => {
    for (const k of ['me', 'home-adult-on-true', 'library-adult-off', 'series-12', 'book-3', 'agenda-local-adult-off-true']) expect(isKept(k)).toBe(true);
    for (const k of ['person-3', 'book-text-3', 'requests', 'chapter-9', 'me/stats']) expect(isKept(k)).toBe(false);
  });

  it('accounts, servers and formats never read each other, and a folder does not say whose it is', async () => {
    expect(folderOf('http://a', 'Ann')).toBe(folderOf('http://a', 'ann'));
    expect(folderOf('http://a', 'ann')).not.toBe(folderOf('http://b', 'ann'));
    expect(folderOf('http://a', 'ann')).not.toMatch(/ann/);
    const { disk, files } = memoryDisk();
    const ann = new Kept(folderOf('http://a', 'ann'), disk);
    ann.write('me', { username: 'ann' }, 1);
    await ann.flush();
    const bob = new Kept(folderOf('http://a', 'bob'), disk);
    expect(await bob.read('me')).toBeNull();
    expect(files.size).toBe(0); // what another account left is gone
  });

  it('after signing out nothing is left, and nothing late is written', async () => {
    const { disk, files } = memoryDisk();
    const k = new Kept('v1-a', disk);
    k.write('me', 1, 1);
    await k.flush();
    k.write('series-1', 1, 1);
    await k.erase(true);
    k.write('series-2', 1, 1);
    await k.flush();
    expect(files.size).toBe(0);
    expect(await k.read('me')).toBeNull();
  });

  it('has a ceiling: the oldest go first', async () => {
    const { disk } = memoryDisk();
    const k = new Kept('v1-a', disk, 250);
    for (const n of [1, 2, 3]) {
      k.write(`series-${n}`, 'x'.repeat(60), n);
      await k.flush();
    }
    expect(await k.read('series-1')).toBeNull();
    expect(await k.read('series-3')).not.toBeNull();
  });

  it('what Home opens on stays when pages have to go', async () => {
    const { disk } = memoryDisk();
    const k = new Kept('v1-a', disk, 250);
    k.write('library-adult-off', 'x'.repeat(60), 1);
    k.write('series-1', 'x'.repeat(60), 2);
    k.write('series-2', 'x'.repeat(60), 3);
    await k.flush();
    expect(await k.read('library-adult-off')).not.toBeNull();
    expect(await k.read('series-1')).toBeNull();
  });

  it('signing out and in again at once: the erasing never takes what the new sign-in keeps', async () => {
    const { disk } = memoryDisk();
    const drop = disk.drop;
    disk.drop = async (f) => {
      await new Promise((r) => setTimeout(r, 20));
      await drop(f);
    };
    const old = new Kept('v1-a', disk);
    old.write('me', 'old', 1);
    await old.flush();
    void old.erase(true);
    const again = new Kept('v1-a', disk);
    expect(await again.read('me')).toBeNull();
    again.write('me', 'new', 2);
    await again.flush();
    expect((await new Kept('v1-a', disk).read('me'))?.data).toBe('new');
  });

  it('a file cut short is as good as none', async () => {
    const { disk } = memoryDisk();
    await disk.write('v1-a', 'me.en', '{"key":"me","at":1,"da');
    expect(await new Kept('v1-a', disk).read('me')).toBeNull();
  });
});

describe('the cache with a device behind it', () => {
  const signedIn = (disk: KeptDisk, name = 'ann') => {
    const client = {} as Client;
    openOwner(client, new Kept(folderOf('http://a', name), disk));
    return client;
  };

  it('a new start opens on what was kept, but asks again', async () => {
    vi.useFakeTimers();
    const { disk } = memoryDisk();
    const first = signedIn(disk);
    keep(first, 'series-1', { title: 'A' });
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS + 1);
    const next = signedIn(disk);
    expect(cached(next, 'series-1')).toBeUndefined();
    expect(await restore(next, 'series-1')).toBe(true);
    expect(cached(next, 'series-1')?.data).toEqual({ title: 'A' });
    expect(isFresh(next, 'series-1', 1e12)).toBe(false);
    expect(needsFirstLoad(next, 'series-1')).toBe(true);
  });

  it('never puts an old answer over a new one', async () => {
    const { disk } = memoryDisk();
    await disk.write(folderOf('http://a', 'ann'), 'series-1.en', JSON.stringify({ key: 'series-1', at: 1, data: 'old' }));
    const c = signedIn(disk);
    const reading = restore(c, 'series-1');
    keep(c, 'series-1', 'new');
    await reading;
    expect(cached(c, 'series-1')?.data).toBe('new');
  });

  it('a renewed client of the same account goes on with the same answers; signing out ends them', async () => {
    const { disk, files } = memoryDisk();
    const kept = new Kept('v1-a', disk);
    const one = {} as Client;
    const two = {} as Client;
    openOwner(one, kept);
    keep(one, 'me', { id: 1 });
    openOwner(two, kept);
    expect(cached(two, 'me')?.data).toEqual({ id: 1 });
    await dropOwner(two);
    expect(cached(two, 'me')).toBeUndefined();
    expect(cached(one, 'me')).toBeUndefined();
    expect(files.size).toBe(0);
  });
});
