import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { cleanUpOffline, downloadChapter, loadIndex, promoteChapter, removeChapter } from './offline';
import { PACK_ENTRY_BYTES, PACK_HEADER_BYTES, WHOLE_PAGE_SLICE } from './pack';
import { pagesSettled, setPagesLoading } from './pagesLoading';

/** A small file system in memory: paths of folders and files. */
const fs = vi.hoisted(() => ({
  dirs: new Set<string>(),
  files: new Map<string, number>(),
  free: Number.NaN as number,
  download: null as null | ((url: string, path: string, signal?: AbortSignal) => Promise<void>),
}));

vi.mock('expo-file-system', () => {
  const join = (parent: unknown, name?: string) => {
    const base = typeof parent === 'string' ? parent : (parent as { uri: string }).uri;
    return name === undefined ? base : `${base}/${name}`;
  };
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
    constructor(parent: unknown, name?: string) {
      this.uri = join(parent, name);
      this.name = name ?? this.uri.split('/').pop() ?? '';
    }
    get exists() {
      return fs.files.has(this.uri);
    }
    get size() {
      return fs.files.get(this.uri) ?? 0;
    }
    write(content: string | Uint8Array) {
      fs.files.set(this.uri, typeof content === 'string' ? content.length : content.byteLength);
    }
    copy(dest: File) {
      const sz = fs.files.get(this.uri);
      if (sz !== undefined) fs.files.set(dest.uri, sz);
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

const detail = (id: number, pages: number, extra: Record<string, unknown> = {}) => ({
  id,
  series_id: 1,
  series_title: 'Solo Saga',
  number: id,
  title: null,
  label: `Ch ${id}`,
  version: 'v1',
  pages: Array.from({ length: pages }, (_, i) => ({ index: i, url: `/api/chapters/${id}/pages/${i}`, width: 1600, height: 2400 })),
  prev: null,
  next: null,
  progress: null,
  ...extra,
});

const client = (pages = 4, extra: Record<string, unknown> = {}) =>
  ({
    token: 'tok',
    chapter: async (id: number) => detail(id, pages, extra),
    url: (u: string) => `http://nas${u}`,
    imageUrl: (u: string) => `http://nas${u}`,
  }) as unknown as Client;

function makePack(items: { pageIndex: number; bytes: Uint8Array }[]): Uint8Array {
  const headerAndTable = PACK_HEADER_BYTES + items.length * PACK_ENTRY_BYTES;
  const total = headerAndTable + items.reduce((s, it) => s + it.bytes.byteLength, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x52, 0x50, 0x4b], 0);
  view.setUint16(4, 1, true);
  view.setUint16(6, items.length, true);
  view.setUint32(12, total, true);
  let off = headerAndTable;
  items.forEach((it, i) => {
    const r = PACK_HEADER_BYTES + i * PACK_ENTRY_BYTES;
    view.setUint16(r, it.pageIndex, true);
    view.setUint16(r + 2, WHOLE_PAGE_SLICE, true);
    view.setUint16(r + 4, 2, true); // webp
    view.setUint32(r + 8, off, true);
    view.setUint32(r + 12, it.bytes.byteLength, true);
    out.set(it.bytes, off);
    off += it.bytes.byteLength;
  });
  return out;
}

beforeEach(async () => {
  fs.dirs.clear();
  fs.files.clear();
  fs.free = Number.NaN;
  fs.download = null;
  setPagesLoading(false);
  vi.mocked(Image.getCachePathAsync).mockResolvedValue(null);
  await AsyncStorage.clear();
});

afterEach(() => {
  setPagesLoading(false);
});

describe('downloadChapter', () => {
  it('saves compressed balanced pages by default and adds the chapter to the index', async () => {
    const urls: string[] = [];
    fs.download = async (url) => {
      urls.push(url);
    };
    const entry = await downloadChapter(client(), 7);
    expect(entry).toMatchObject({ chapterId: 7, pages: 4, bytes: 400, source: 'pinned', quality: 'balanced' });
    expect(urls.filter((u) => u.includes('/pages/'))).toEqual([
      'http://nas/api/chapters/7/pages/0?w=1080',
      'http://nas/api/chapters/7/pages/1?w=1080',
      'http://nas/api/chapters/7/pages/2?w=1080',
      'http://nas/api/chapters/7/pages/3?w=1080',
    ]);
    expect(fs.files.has('/doc/chapters/7/chapter.json')).toBe(true);
    expect(Object.keys(await loadIndex())).toEqual(['7']);
  });

  it('requests compact (?w=720&lite=1) or original (no variant) quality according to options', async () => {
    const compactUrls: string[] = [];
    fs.download = async (url) => {
      compactUrls.push(url);
    };
    const cEntry = await downloadChapter(client(2), 11, undefined, undefined, { quality: 'compact', source: 'ring' });
    expect(cEntry).toMatchObject({ source: 'ring', quality: 'compact' });
    expect(compactUrls.filter((u) => u.includes('/pages/'))).toEqual([
      'http://nas/api/chapters/11/pages/0?w=720&lite=1',
      'http://nas/api/chapters/11/pages/1?w=720&lite=1',
    ]);

    const origUrls: string[] = [];
    fs.download = async (url) => {
      origUrls.push(url);
    };
    await downloadChapter(client(2), 12, undefined, undefined, { quality: 'original' });
    expect(origUrls.filter((u) => u.includes('/pages/'))).toEqual([
      'http://nas/api/chapters/12/pages/0',
      'http://nas/api/chapters/12/pages/1',
    ]);
  });

  it('reuses pages already present in expo-image disk cache with zero network downloads', async () => {
    fs.files.set('file:///cache/img/p0', 777);
    fs.files.set('file:///cache/img/p1', 888);
    vi.mocked(Image.getCachePathAsync).mockImplementation(async (key: string) => {
      if (key.includes('/pages/0')) return '/cache/img/p0';
      if (key.includes('/pages/1')) return '/cache/img/p1';
      return null;
    });
    const downloaded: string[] = [];
    fs.download = async (url) => {
      downloaded.push(url);
    };
    const entry = await downloadChapter(client(2), 9);
    expect(entry.bytes).toBe(777 + 888);
    expect(downloaded.filter((u) => u.includes('/pages/'))).toEqual([]);
  });

  it('downloads chapters in 1 RTT via MRPK chapter pack when pack_url is available, falling back on 404', async () => {
    const pack = makePack([
      { pageIndex: 0, bytes: new Uint8Array(50) },
      { pageIndex: 1, bytes: new Uint8Array(60) },
    ]);
    const pageDownloads: string[] = [];
    fs.download = async (url) => {
      if (url.includes('/pages/')) pageDownloads.push(url);
    };
    const packCalls: string[] = [];
    const fetchImpl = async (url: string) => {
      packCalls.push(url);
      return new Response(new Uint8Array(pack), { status: 200, headers: { 'Content-Type': 'application/x-manhua-pack' } });
    };
    const entry = await downloadChapter(client(2, { pack_url: '/api/chapters/21/pack' }), 21, undefined, undefined, { fetchImpl });
    expect(packCalls).toEqual(['http://nas/api/chapters/21/pack?w=1080']);
    expect(pageDownloads).toEqual([]);
    expect(entry.bytes).toBe(110);

    // Older server returning 404 on /pack falls back to per-page downloads smoothly
    const fallback = await downloadChapter(client(2, { pack_url: '/api/chapters/22/pack' }), 22, undefined, undefined, {
      fetchImpl: async () => new Response('missing', { status: 404 }),
    });
    expect(pageDownloads).toHaveLength(2);
    expect(fallback.bytes).toBe(200);
  });

  it('promotes a ring-buffered chapter to pinned with zero network traffic', async () => {
    await downloadChapter(client(2), 30, undefined, undefined, { quality: 'compact', source: 'ring' });
    expect((await loadIndex())['30'].source).toBe('ring');

    const downloads: string[] = [];
    fs.download = async (url) => {
      downloads.push(url);
    };
    const promoted = await downloadChapter(client(2), 30, undefined, undefined, { source: 'pinned' });
    expect(promoted.source).toBe('pinned');
    expect(downloads).toEqual([]);
    expect((await promoteChapter(30))?.source).toBe('pinned');
  });

  it('tries a page that failed again before the chapter fails', async () => {
    const tries = new Map<string, number>();
    fs.download = async (url) => {
      const n = (tries.get(url) ?? 0) + 1;
      tries.set(url, n);
      if (url.includes('/pages/1') && n < 3) throw new Error('network');
    };
    await expect(downloadChapter(client(), 7)).resolves.toMatchObject({ chapterId: 7 });
    expect(tries.get('http://nas/api/chapters/7/pages/1?w=1080')).toBe(3);
  });

  it('fails after the last try, once every page on its way is done, and leaves no folder', async () => {
    let writesAfterFailure = 0;
    let failedAt = 0;
    fs.download = async (url) => {
      if (url.includes('/pages/0')) {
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

  it('waits on hold() before starting /pack, and drains the pack stream without pausing if pagesLoading flips true mid-response', async () => {
    const p0 = new Uint8Array(50);
    const p1 = new Uint8Array(60);
    const p2 = new Uint8Array(70);
    const pack = makePack([
      { pageIndex: 0, bytes: p0 },
      { pageIndex: 1, bytes: p1 },
      { pageIndex: 2, bytes: p2 },
    ]);
    const split = PACK_HEADER_BYTES + 3 * PACK_ENTRY_BYTES + p0.byteLength;

    let fetchCalls = 0;
    const fetchImpl = async () => {
      fetchCalls++;
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(ctrl) {
          if (step === 0) {
            step++;
            ctrl.enqueue(pack.subarray(0, split));
          } else if (step === 1) {
            step++;
            ctrl.enqueue(pack.subarray(split));
          } else {
            ctrl.close();
          }
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-manhua-pack' } });
    };

    const hold = vi.fn(() => pagesSettled());
    setPagesLoading(true);

    const downloadPromise = downloadChapter(
      client(3, { pack_url: '/api/chapters/40/pack' }),
      40,
      (done) => {
        if (done === 1) setPagesLoading(true);
      },
      undefined,
      { fetchImpl, hold },
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(hold).toHaveBeenCalledTimes(1);
    expect(fetchCalls).toBe(0);

    setPagesLoading(false);
    const entry = await Promise.race([
      downloadPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Pack stalled mid-stream while pagesLoading was true')), 500)),
    ]);

    expect(fetchCalls).toBe(1);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(entry.bytes).toBe(50 + 60 + 70);
    expect(fs.files.has('/doc/chapters/40/p0')).toBe(true);
    expect(fs.files.has('/doc/chapters/40/p1')).toBe(true);
    expect(fs.files.has('/doc/chapters/40/p2')).toBe(true);
  });

  it('waits on hold() before each per-page download and aborts cleanly if cancelled while held', async () => {
    const started: string[] = [];
    const resolvers: (() => void)[] = [];
    fs.download = async (url) => {
      if (!url.includes('/pages/')) return;
      started.push(url);
      if (started.length === 1) setPagesLoading(true);
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
    };

    const hold = vi.fn(() => pagesSettled());
    setPagesLoading(true);
    const p = downloadChapter(client(4), 41, undefined, undefined, { hold });

    await new Promise((r) => setTimeout(r, 20));
    expect(started).toEqual([]);

    setPagesLoading(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toHaveLength(3);

    while (resolvers.length) resolvers.shift()!();
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toHaveLength(3);

    setPagesLoading(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toHaveLength(4);
    while (resolvers.length) resolvers.shift()!();

    const entry = await p;
    expect(entry.pages).toBe(4);
    expect(hold).toHaveBeenCalledTimes(4);

    // Aborting while held before /pack cancels cleanly without starting a network request
    const ac = new AbortController();
    let packFetched = false;
    setPagesLoading(true);
    const aborted = downloadChapter(
      client(2, { pack_url: '/api/chapters/42/pack' }),
      42,
      undefined,
      ac.signal,
      {
        fetchImpl: async () => {
          packFetched = true;
          return new Response('', { status: 404 });
        },
        hold: () => pagesSettled(ac.signal),
      },
    );
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    await expect(aborted).rejects.toThrow('Cancelled');
    expect(packFetched).toBe(false);
    expect(fs.dirs.has('/doc/chapters/42')).toBe(false);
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
