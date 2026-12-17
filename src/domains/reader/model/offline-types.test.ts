import { describe, expect, it } from 'vitest';

import { hasRoomFor, NoSpaceError, OfflineEntry, orphanFolders, pool, queueToResume, queueToSave, RESERVE_BYTES, staleEntries } from './offline-types';

const entry = (chapterId: number): OfflineEntry => ({
  chapterId,
  seriesId: 1,
  seriesTitle: 'S',
  label: `Ch ${chapterId}`,
  number: chapterId,
  pages: 3,
  bytes: 10,
  at: 0,
  version: '1',
});

describe('pool', () => {
  it('waits for the pages already on their way before it fails, and starts no new ones', async () => {
    const settled: number[] = [];
    const started: number[] = [];
    const p = pool([0, 1, 2, 3, 4, 5], 3, async (n) => {
      started.push(n);
      if (n === 0) throw new Error('page 0');
      await new Promise((r) => setTimeout(r, 10));
      settled.push(n);
    });
    await expect(p).rejects.toThrow('page 0');
    // 1 and 2 were already downloading: the folder may only go once they are done
    expect(settled.sort()).toEqual([1, 2]);
    expect(started.sort()).toEqual([0, 1, 2]);
  });

  it('says Cancelled after an abort, once the work in flight has settled', async () => {
    const ac = new AbortController();
    let inFlight = 0;
    const p = pool([0, 1, 2, 3], 2, async () => {
      inFlight++;
      await new Promise((resolve, reject) => {
        ac.signal.addEventListener('abort', () => setTimeout(() => reject(new Error('AbortError')), 5));
      });
    }, ac.signal);
    await new Promise((r) => setTimeout(r, 1));
    ac.abort();
    await expect(p).rejects.toThrow('Cancelled');
    expect(inFlight).toBe(2);
  });
});

describe('hasRoomFor', () => {
  it('wants room for the pages and a reserve, and lets unknown space pass', () => {
    expect(hasRoomFor(10, RESERVE_BYTES + 10 * 1024 ** 2)).toBe(true);
    expect(hasRoomFor(10, RESERVE_BYTES + 9 * 1024 ** 2)).toBe(false);
    expect(hasRoomFor(10, 0)).toBe(false);
    expect(hasRoomFor(10, Number.NaN)).toBe(true);
    expect(hasRoomFor(10, undefined)).toBe(true);
  });

  it('has a translated message', () => {
    expect(new NoSpaceError().message).toBe('Not enough space on this device');
  });
});

describe('cleanup after the app was killed', () => {
  it('deletes chapter folders without chapter.json or without an index entry, never the covers', () => {
    const index = { '1': entry(1), '2': entry(2) };
    const folders = [
      { name: '1', complete: true },
      { name: '2', complete: false },
      { name: '3', complete: true },
      { name: '4', complete: false },
      { name: 'covers', complete: false },
    ];
    expect(orphanFolders(folders, index)).toEqual([2, 3, 4]);
  });

  it('drops index entries whose files are gone', () => {
    const index = { '1': entry(1), '2': entry(2), '5': entry(5) };
    expect(staleEntries(index, [{ name: '1', complete: true }, { name: '2', complete: false }])).toEqual([2, 5]);
  });
});

describe('the download queue kept on the device', () => {
  const items = [
    { chapterId: 1, label: 'Ch 1', seriesTitle: 'S' },
    { chapterId: 2, label: 'Ch 2', seriesTitle: 'S' },
  ];

  it('is kept with the server it is for, and nothing is kept when it is empty', () => {
    expect(queueToSave(items, 'http://nas')).toEqual({ server: 'http://nas', items });
    expect(queueToSave([], 'http://nas')).toBeNull();
    expect(queueToSave(items, null)).toBeNull();
  });

  it('comes back only for the same server, without chapters already saved, and ignores junk', () => {
    const saved = { server: 'http://nas', items };
    expect(queueToResume(saved, 'http://nas', {})).toEqual(items);
    expect(queueToResume(saved, 'http://nas', { '1': entry(1) })).toEqual([items[1]]);
    expect(queueToResume(saved, 'http://other', {})).toEqual([]);
    expect(queueToResume(null, 'http://nas', {})).toEqual([]);
    expect(queueToResume({ server: 'http://nas', items: [{ chapterId: 'x' }] } as never, 'http://nas', {})).toEqual([]);
  });
});
