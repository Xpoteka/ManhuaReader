import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The phone's storage stays small (owner rule since 1.25.0): a ceiling, and pages of the last chapters only. */
const { image, deleted, info } = vi.hoisted(() => ({
  info: vi.fn(async (_uri: string) => ({ exists: true, size: 1234 })),
  deleted: [] as string[],
  image: {
    configureCache: vi.fn(),
    clearDiskCache: vi.fn(async () => true),
    clearMemoryCache: vi.fn(async () => true),
    getCachePathAsync: vi.fn(async (key: string) => `/cache/${key}`),
  },
}));
vi.mock('expo-image', () => ({ Image: image }));
vi.mock('expo-file-system', () => {
  class File {
    exists = true;
    constructor(public uri: string) {}
    delete() {
      deleted.push(this.uri);
    }
  }
  return { File, Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } } };
});
vi.mock('expo-file-system/legacy', () => ({ getInfoAsync: info }));

const load = async () => {
  vi.resetModules();
  return import('./pictureCache');
};

beforeEach(async () => {
  deleted.length = 0;
  await AsyncStorage.clear();
});

describe('pictures kept on the phone', () => {
  it('sets disk and memory cache ceilings, once', async () => {
    const cache = await load();
    cache.startPictureCache();
    cache.startPictureCache();
    expect(image.configureCache).toHaveBeenCalledTimes(1);
    expect(image.configureCache).toHaveBeenCalledWith({
      maxDiskSize: 200 * 1024 * 1024,
      maxMemoryCost: 64 * 1024 * 1024,
      maxMemoryCount: 200,
    });
  });

  it('chapters only fetched ahead never push out what was read, and have a ceiling too (1.46.0)', async () => {
    const cache = await load();
    for (const id of [1, 2, 3]) cache.notePage(id, `c${id}`);
    for (const id of [11, 12, 13, 14]) cache.notePage(id, `c${id}`, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(await cache.forgetOldPages()).toBe(1);
    expect(deleted).toEqual(['file:///cache/c11']);
    cache.notePage(12, 'c12p2'); // opened now: the oldest one read makes room
    await new Promise((r) => setTimeout(r, 0));
    expect(await cache.forgetOldPages()).toBe(1);
    expect(deleted).toEqual(['file:///cache/c11', 'file:///cache/c1']);
  });

  it('keeps the pages of the last three chapters read, and takes older ones off the phone', async () => {
    const cache = await load();
    for (const id of [1, 2, 3, 4]) {
      cache.notePage(id, `c${id}p1`);
      cache.notePage(id, `c${id}p2`);
    }
    cache.notePage(1, 'c1p1'); // chapter 1 opened again: it is recent now
    await new Promise((r) => setTimeout(r, 0));
    expect(await cache.forgetOldPages()).toBe(2);
    expect(deleted).toEqual(['file:///cache/c2p1', 'file:///cache/c2p2']);
    expect(await cache.forgetOldPages()).toBe(0);
  });

  it('clears what it kept, but never saved chapters', async () => {
    const cache = await load();
    await cache.clearPictures();
    expect(image.clearDiskCache).toHaveBeenCalled();
  });

  it('counts only the kept pictures, never the files of saved chapters (thousands of them)', async () => {
    const cache = await load();
    expect(await cache.keptBytes()).toBe(1234);
    expect(info.mock.calls).toEqual([['file:///cache/']]);
    info.mockRejectedValueOnce(new Error('no such folder'));
    expect(await cache.keptBytes()).toBe(0);
  });

  it('clears poisoned pre-1.52 slice disk cache once on upgrade from version 1 to 2', async () => {
    await AsyncStorage.setItem('manhuareader.pictureCacheVersion', '1');
    const cache = await load();
    cache.startPictureCache();
    await new Promise((r) => setTimeout(r, 0));
    expect(image.clearDiskCache).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem('manhuareader.pictureCacheVersion')).toBe('2');

    // A subsequent app launch at version 2 leaves the disk cache untouched
    image.clearDiskCache.mockClear();
    const nextStart = await load();
    nextStart.startPictureCache();
    await new Promise((r) => setTimeout(r, 0));
    expect(image.clearDiskCache).not.toHaveBeenCalled();
  });

  it('retries clearing disk cache on the next launch if clearDiskCache fails during upgrade', async () => {
    await AsyncStorage.setItem('manhuareader.pictureCacheVersion', '1');
    image.clearDiskCache.mockRejectedValueOnce(new Error('disk busy'));
    const cache = await load();
    cache.startPictureCache();
    await new Promise((r) => setTimeout(r, 0));
    expect(image.clearDiskCache).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem('manhuareader.pictureCacheVersion')).toBe('1');
  });
});
