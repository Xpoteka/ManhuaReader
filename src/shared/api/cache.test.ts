import { describe, expect, it, vi } from 'vitest';

import type { Client } from './client';
import { cached, cacheSize, invalidate, isFresh, keep, load, MAX_CACHE_ENTRIES, mutating, mutationsSettled, MUTATION_WAIT_MS, needsFirstLoad, sameAs } from './cache';
import { holdsWords, searchWords } from '@/domains/library/model/search';
import type { LibraryCard } from '@/domains/library/model/library';

const client = () => ({}) as Client;

describe('sameAs', () => {
  it('returns the old value when nothing changed', () => {
    const a = [
      { id: 1, tags: ['x'], next: { id: 3 } },
      { id: 2, tags: [], next: null },
    ];
    const b = JSON.parse(JSON.stringify(a));
    expect(sameAs(a, b)).toBe(a);
  });

  it('keeps unchanged cards and replaces the changed one', () => {
    const a = [
      { id: 1, unread: 2 },
      { id: 2, unread: 0 },
    ];
    const out = sameAs(a, [
      { id: 1, unread: 2 },
      { id: 2, unread: 1 },
    ]);
    expect(out).not.toBe(a);
    expect(out[0]).toBe(a[0]);
    expect(out[1]).toEqual({ id: 2, unread: 1 });
  });

  it('sees added and removed keys and items', () => {
    const a = { x: 1 } as Record<string, number>;
    expect(sameAs(a, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
    expect(sameAs({ x: 1, y: 2 } as Record<string, number>, { x: 1 })).toEqual({ x: 1 });
    const list = [1, 2];
    expect(sameAs(list, [1, 2, 3])).toEqual([1, 2, 3]);
    expect(sameAs(list, [1])).toEqual([1]);
  });
});

describe('the shared cache', () => {
  it('a load asked for before a change was answered is neither joined nor kept as fresh', async () => {
    const c = client();
    let answer = (_: string) => {};
    const old = load(c, 'k', () => new Promise<string>((r) => (answer = r)));
    invalidate(c); // a chapter was saved as read meanwhile
    const next = load(c, 'k', async () => 'after');
    expect(await next).toBe('after');
    answer('before');
    expect(await old).toBe('before');
    expect(cached(c, 'k')?.data).toBe('after');
    const late = load(c, 'other', () => new Promise<string>((r) => (answer = r)));
    invalidate(c);
    answer('before');
    await late;
    expect(isFresh(c, 'other', 60_000)).toBe(false);
  });

  it('keeps by client and key, and an equal answer keeps the first objects', () => {
    const c = client();
    expect(cached(c, 'k')).toBeUndefined();
    const first = keep(c, 'k', [{ id: 1 }]);
    expect(cached(c, 'k')?.data).toBe(first);
    expect(keep(c, 'k', [{ id: 1 }])).toBe(first);
    expect(cached(client(), 'k')).toBeUndefined();
  });

  it('asks once while a load is on its way', async () => {
    const c = client();
    const fetch = vi.fn(async () => [{ id: 1 }]);
    const [a, b] = await Promise.all([load(c, 'lib', fetch), load(c, 'lib', fetch)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    // a new load after it: asked again, and the same answer is the same object
    expect(await load(c, 'lib', fetch)).toBe(a);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('a failed load is not kept and can be asked again', async () => {
    const c = client();
    await expect(load(c, 'x', async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(cached(c, 'x')).toBeUndefined();
    expect(await load(c, 'x', async () => 5)).toBe(5);
  });

  it('bounds total entries by LRU and caps heavy detail buckets', () => {
    const c = client();
    // Book text bucket is capped at 2
    keep(c, 'book-text-1', { text: 'a' });
    keep(c, 'book-text-2', { text: 'b' });
    keep(c, 'book-text-3', { text: 'c' });
    expect(cached(c, 'book-text-1')).toBeUndefined();
    expect(cached(c, 'book-text-2')?.data).toEqual({ text: 'b' });
    expect(cached(c, 'book-text-3')?.data).toEqual({ text: 'c' });

    // Total entries stay capped at MAX_CACHE_ENTRIES
    for (let i = 0; i < MAX_CACHE_ENTRIES + 30; i++) keep(c, `k-${i}`, i);
    expect(cacheSize(c)).toBeLessThanOrEqual(MAX_CACHE_ENTRIES);
    expect(cached(c, 'k-0')).toBeUndefined();
    expect(cached(c, `k-${MAX_CACHE_ENTRIES + 29}`)?.data).toBe(MAX_CACHE_ENTRIES + 29);
  });

  it('tracks freshness and immediately invalidates all keys after a mutation', () => {
    const c = client();
    keep(c, 'library', [{ id: 1 }]);
    expect(isFresh(c, 'library', 15_000)).toBe(true);
    invalidate(c);
    expect(isFresh(c, 'library', 15_000)).toBe(false);
    // Data is still cached for instant stale-while-revalidate display
    expect(cached(c, 'library')?.data).toEqual([{ id: 1 }]);
    keep(c, 'library', [{ id: 1 }]);
    expect(isFresh(c, 'library', 15_000)).toBe(true);
  });

  it('a screen coming back can wait for a change still on its way (1.32.0)', async () => {
    const c = client();
    expect(mutationsSettled(c)).toBeNull();
    let answer!: () => void;
    let fail!: (e: Error) => void;
    const put = new Promise<void>((done) => (answer = done));
    const post = new Promise<void>((_ok, no) => (fail = no));
    post.catch(() => {});
    mutating(c, put);
    mutating(c, post);
    let settled = false;
    void mutationsSettled(c)!.then(() => (settled = true));
    answer();
    await Promise.resolve();
    expect(settled).toBe(false); // the other one is still on its way
    fail(new Error('offline')); // a change that fails counts as answered
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(true);
    expect(mutationsSettled(c)).toBeNull();
    expect(mutationsSettled(client())).toBeNull(); // by client
  });

  it('never waits long for a change that hangs', async () => {
    vi.useFakeTimers();
    try {
      const c = client();
      mutating(c, new Promise(() => {}));
      let settled = false;
      void mutationsSettled(c)!.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(MUTATION_WAIT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the search', () => {
  const card = (id: number, title: string): LibraryCard =>
    ({
      id,
      title,
      cover: '',
      type: null,
      status: '',
      year: null,
      genres: [],
      adult: false,
      chapters: 1,
      read: 0,
      unread: 1,
      last_read_at: null,
      latest_chapter: null,
      next: null,
    }) as LibraryCard;

  it('finds every word, in any order, whatever the case or the accents', () => {
    const cards = [card(1, 'Pokémon Garden'), card(2, 'Night Garden'), card(3, 'Tower')];
    const ids = (q: string) => cards.filter((c) => holdsWords(c, searchWords(q))).map((c) => c.id);
    expect(ids('pokemon')).toEqual([1]);
    expect(ids('GARDEN')).toEqual([1, 2]);
    expect(ids('garden  night')).toEqual([2]);
    expect(ids('gard pok')).toEqual([1]);
    expect(ids('garden castle')).toEqual([]);
    // the same card again (its text is folded once and kept)
    expect(ids('pokémon')).toEqual([1]);
    expect(searchWords('  ')).toEqual([]);
  });
});

describe('needsFirstLoad', () => {
  it('is true only while nothing is kept for the key and nothing is on its way', async () => {
    const c = client();
    expect(needsFirstLoad(c, 'library-x')).toBe(true);
    let answer!: (v: number[]) => void;
    const pending = load(c, 'library-x', () => new Promise<number[]>((r) => (answer = r)));
    expect(needsFirstLoad(c, 'library-x')).toBe(false); // on its way: a second screen joins it
    answer([1]);
    await pending;
    expect(needsFirstLoad(c, 'library-x')).toBe(false); // kept
    expect(needsFirstLoad(c, 'library-y')).toBe(true);
    expect(needsFirstLoad(client(), 'library-x')).toBe(true); // another sign-in keeps its own
  });

  it('is true again after a first load failed', async () => {
    const c = client();
    await expect(load(c, 'k', () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(needsFirstLoad(c, 'k')).toBe(true);
  });
});
