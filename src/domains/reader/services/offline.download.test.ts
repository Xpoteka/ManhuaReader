import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { cleanUpOffline, downloadChapter, loadIndex, removeChapter } from './offline';

/** A small file system in memory: paths of folders and files. */
const fs = vi.hoisted(() => ({
  dirs: new Set<string>(),
  files: new Map<string, number>(),
  free: Number.NaN as number,
  download: null as null | ((url: string, path: string, signal?: AbortSignal) => Promise<void>),
}));

vi.mock('expo-file-system', () => {
  const join = (parent: unknown, name: string) => `${typeof parent === 'string' ? parent : (parent as { uri: string }).uri}/${name}`;
  class Directory {
    uri: string;
    name: string;
    constructor(parent: unknown, name: string) {
      this.uri = join(parent, name);
      this.name = name;
    }
    get exists() {
      return fs.dirs.has(this.uri);
    }
    create() {
      const parts = this.uri.split('/');
      for (let i = 2; i <= parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
    }
    delete() {
      for (const d of [...fs.dirs]) if (d === this.uri || d.startsWith(`${this.uri}/`)) fs.dirs.delete(d);
      for (const f of [...fs.files.keys()]) if (f.startsWith(`${this.uri}/`)) fs.files.delete(f);
    }
    list() {
      const kids = [...fs.dirs].filter((d) => d.startsWith(`${this.uri}/`) && !d.slice(this.uri.length + 1).includes('/'));
      return kids.map((d) => new Directory(this.uri, d.slice(this.uri.length + 1)));
    }
  }
  class File {
    uri: string;
    name: string;
    constructor(parent: unknown, name: string) {
      this.uri = join(parent, name);
      this.name = name;
    }
    get exists() {
      return fs.files.has(this.uri);
    }
    get size() {
      return fs.files.get(this.uri) ?? 0;
    }
    write(text: string) {
      fs.files.set(this.uri, text.length);
    }
    delete() {
      fs.files.delete(this.uri);
    }
    async text() {
      return '{}';
    }
    static async downloadFileAsync(url: string, to: File, options?: { signal?: AbortSignal }) {
      await fs.download?.(url, to.uri, options?.signal);
      fs.files.set(to.uri, 100);
      return to;
    }
  }
  return {
    Directory,
    File,
    Paths: {
      document: '/doc',
      cache: '/cache',
      get availableDiskSpace() {
        return fs.free;
      },
    },
  };
});

const detail = (id: number, pages: number) => ({
  id,
  series_id: 1,
  series_title: 'Solo Saga',
  number: id,
  title: null,
  label: `Ch ${id}`,
  version: 'v1',
  pages: Array.from({ length: pages }, (_, i) => ({ url: `/api/chapters/${id}/pages/${i}` })),
  prev: null,
  next: null,
  progress: null,
});

const client = (pages = 4) =>
  ({
    chapter: async (id: number) => detail(id, pages),
    imageUrl: (u: string) => `http://nas${u}`,
  }) as unknown as Client;

beforeEach(async () => {
  fs.dirs.clear();
  fs.files.clear();
  fs.free = Number.NaN;
  fs.download = null;
  await AsyncStorage.clear();
});

describe('downloadChapter', () => {
  it('saves the pages and the chapter, and adds it to the index', async () => {
    const entry = await downloadChapter(client(), 7);
    expect(entry).toMatchObject({ chapterId: 7, pages: 4, bytes: 400 });
    expect(fs.files.has('/doc/chapters/7/chapter.json')).toBe(true);
    expect(Object.keys(await loadIndex())).toEqual(['7']);
  });

  it('tries a page that failed again before the chapter fails', async () => {
    const tries = new Map<string, number>();
    fs.download = async (url) => {
      const n = (tries.get(url) ?? 0) + 1;
      tries.set(url, n);
      if (url.endsWith('/pages/1') && n < 3) throw new Error('network');
    };
    await expect(downloadChapter(client(), 7)).resolves.toMatchObject({ chapterId: 7 });
    expect(tries.get('http://nas/api/chapters/7/pages/1')).toBe(3);
  });

  it('fails after the last try, once every page on its way is done, and leaves no folder', async () => {
    let writesAfterFailure = 0;
    let failedAt = 0;
    fs.download = async (url) => {
      if (url.endsWith('/pages/0')) {
        failedAt = Date.now();
        throw new Error('gone');
      }
      await new Promise((r) => setTimeout(r, 30));
      if (failedAt) writesAfterFailure++;
    };
    await expect(downloadChapter(client(6), 7)).rejects.toThrow('gone');
    expect(writesAfterFailure).toBeGreaterThan(0);
    expect(fs.dirs.has('/doc/chapters/7')).toBe(false);
    expect([...fs.files.keys()].some((f) => f.startsWith('/doc/chapters/7/'))).toBe(false);
    expect(await loadIndex()).toEqual({});
  }, 10_000);

  it('hands the cancel to the downloads themselves, and cleans up after them', async () => {
    const ac = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    fs.download = (_url, _path, signal) => {
      signals.push(signal);
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    };
    const p = downloadChapter(client(), 7, undefined, ac.signal);
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await expect(p).rejects.toThrow('Cancelled');
    expect(signals.length).toBe(3);
    expect(signals.every((s) => s === ac.signal)).toBe(true);
    expect(fs.dirs.has('/doc/chapters/7')).toBe(false);
  });

  it('stops with "Not enough space" when the device is full', async () => {
    fs.free = 10 * 1024 ** 2;
    await expect(downloadChapter(client(), 7)).rejects.toMatchObject({ name: 'NoSpaceError', message: 'Not enough space on this device' });
    expect(fs.dirs.has('/doc/chapters/7')).toBe(false);
  });

  it('keeps every entry when downloads and removals change the index at the same time', async () => {
    await downloadChapter(client(), 1);
    await Promise.all([downloadChapter(client(), 2), downloadChapter(client(), 3), removeChapter(1), downloadChapter(client(), 4)]);
    expect(Object.keys(await loadIndex()).sort()).toEqual(['2', '3', '4']);
  });
});

describe('cleanUpOffline', () => {
  it('deletes the folder of a download the app was killed in, and forgets entries whose files are gone', async () => {
    await downloadChapter(client(), 1);
    await downloadChapter(client(), 2);
    fs.dirs.add('/doc/chapters/3'); // killed in the middle: no chapter.json
    fs.files.set('/doc/chapters/3/p0', 100);
    fs.dirs.add('/doc/chapters/covers');
    new (await import('expo-file-system')).Directory('/doc/chapters', '2').delete(); // files gone
    await cleanUpOffline();
    expect(fs.dirs.has('/doc/chapters/3')).toBe(false);
    expect(fs.dirs.has('/doc/chapters/1')).toBe(true);
    expect(fs.dirs.has('/doc/chapters/covers')).toBe(true);
    expect(Object.keys(await loadIndex())).toEqual(['1']);
  });
});
