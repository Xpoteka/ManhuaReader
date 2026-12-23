import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveEpubUrl } from './epubCache';

const fs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  downloads: [] as string[],
}));

vi.mock('expo-file-system', () => {
  const join = (p: unknown, n: string) => `${typeof p === 'string' ? p : (p as { uri: string }).uri}/${n}`;
  class Directory {
    uri: string;
    constructor(parent: unknown, name: string) {
      this.uri = join(parent, name);
    }
    create() {}
  }
  class File {
    uri: string;
    constructor(parent: unknown, name: string) {
      this.uri = join(parent, name);
    }
    get exists() {
      return fs.files.has(this.uri);
    }
    get size() {
      return fs.files.get(this.uri)?.length ?? 0;
    }
    delete() {
      fs.files.delete(this.uri);
    }
    async base64() {
      return Buffer.from(fs.files.get(this.uri) ?? '').toString('base64');
    }
    static async downloadFileAsync(url: string, to: File) {
      fs.downloads.push(url);
      fs.files.set(to.uri, `epub-bytes:${url}`);
      return to;
    }
  }
  return { Directory, File, Paths: { cache: '/cache' } };
});

beforeEach(async () => {
  fs.files.clear();
  fs.downloads.length = 0;
  await AsyncStorage.clear();
});

describe('resolveEpubUrl (native local EPUB cache)', () => {
  it('downloads once, serves from disk with zero network on reopen, and evicts beyond 3 EPUBs', async () => {
    const first = await resolveEpubUrl(1, 'http://nas/book/1.epub');
    expect(first.url.startsWith('data:application/epub+zip;base64,')).toBe(true);
    expect(fs.downloads).toHaveLength(1);

    // Second open hits local cache — zero network requests
    const second = await resolveEpubUrl(1, 'http://nas/book/1.epub?token=new');
    expect(second.url).toBe(first.url);
    expect(fs.downloads).toHaveLength(1);

    // Open 3 more books -> book 1 (oldest LRU) is evicted to keep storage bounded to 3 EPUBs
    await resolveEpubUrl(2, 'http://nas/book/2.epub');
    await resolveEpubUrl(3, 'http://nas/book/3.epub');
    await resolveEpubUrl(4, 'http://nas/book/4.epub');
    expect(fs.files.has('/cache/epubs/1.epub')).toBe(false);
    expect(fs.files.has('/cache/epubs/2.epub')).toBe(true);
    expect(fs.files.has('/cache/epubs/3.epub')).toBe(true);
    expect(fs.files.has('/cache/epubs/4.epub')).toBe(true);
  });
});
