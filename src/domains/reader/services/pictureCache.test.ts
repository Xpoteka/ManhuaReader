import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The phone's storage stays small (owner rule since 1.25.0): a ceiling, and pages of the last chapters only. */
const { image, deleted } = vi.hoisted(() => ({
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
  class Directory {
    exists = true;
    size = 1234;
  }
  return { File, Directory, Paths: { cache: '/cache', document: '/doc' } };
});

const load = async () => {
  vi.resetModules();
  return import('./pictureCache');
};

beforeEach(() => {
  deleted.length = 0;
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
    expect(cache.storageUse()).toEqual({ kept: 1234, saved: 1234 });
  });
});
