import { Image } from 'expo-image';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { forgetWarm, isWarm, warmChapter, warmedChapter, warmVariant, type WarmScreen } from './warmChapter';

const net = vi.hoisted(() => ({ cellular: false, online: true }));
vi.mock('@/shared/lib/connection', async (orig) => ({
  ...(await orig<typeof import('@/shared/lib/connection')>()),
  isCellular: () => net.cellular,
  isOnline: () => net.online,
}));
const saved = vi.hoisted(() => ({ ids: [] as number[] }));
vi.mock('./offline', () => ({ offlineChapter: async (id: number) => (saved.ids.includes(id) ? { id } : null) }));

const detail = (id: number, page = 0) => ({
  id,
  series_id: 1,
  version: 'a',
  pages: Array.from({ length: 6 }, (_, index) => ({ index, width: 1000, height: 1500, url: `/api/chapters/${id}/pages/${index}?v=a` })),
  progress: page ? { page, offset: 0, pages: 6, completed: false, updated_at: '2026-01-01T00:00:00Z' } : null,
  prev: null,
  next: null,
});
const make = (page = 0) => {
  const chapter = vi.fn(async (id: number) => detail(id, page));
  const other = vi.fn();
  return { client: { token: 'tok', url: (u: string) => `http://s${u}`, imageUrl: (u: string) => `http://s${u}`, chapter, saveProgress: other, mark: other } as unknown as Client, chapter, other };
};
const screen: WarmScreen = { width: 400, height: 800, mode: () => 'paged' };
const prefetched = () => vi.mocked(Image.prefetch).mock.calls.map(([u]) => /pages\/(\d)/.exec(String(u))![1]);

beforeEach(() => {
  forgetWarm();
  net.cellular = false;
  net.online = true;
  saved.ids = [];
});

describe('warmChapter', () => {
  it('fetches the chapter and the pages around the saved place, for later, and changes nothing', async () => {
    const { client, other } = make(2);
    await warmChapter(client, 5, screen);
    expect(prefetched()).toEqual(['2', '3', '4', '1']);
    expect(vi.mocked(Image.prefetch).mock.calls[0][1]).toMatchObject({ cachePolicy: 'disk', headers: { Authorization: 'Bearer tok', Purpose: 'prefetch' } });
    expect(warmedChapter(client, 5)?.id).toBe(5);
    expect(other).not.toHaveBeenCalled();
  });

  it('tells the reader which copy it fetched, and that it is here', async () => {
    const { client } = make();
    await warmChapter(client, 5, screen);
    const variant = warmVariant('5:0', 400);
    expect(variant).toMatch(/^w=\d+/);
    expect(isWarm(`http://s/api/chapters/5/pages/0?v=a&${variant}`)).toBe(true);
    expect(warmVariant('5:0', 800)).toBeUndefined();
  });

  it('asks for nothing twice', async () => {
    const { client, chapter } = make();
    await Promise.all([warmChapter(client, 5, screen), warmChapter(client, 5, screen)]);
    await warmChapter(client, 5, screen);
    expect(chapter).toHaveBeenCalledTimes(1);
    expect(prefetched()).toEqual(['0', '1', '2']);
  });

  it('on mobile data only the chapter to go on with', async () => {
    net.cellular = true;
    const { client, chapter } = make();
    await warmChapter(client, 5, screen);
    expect(chapter).not.toHaveBeenCalled();
    await warmChapter(client, 5, screen, true);
    expect(chapter).toHaveBeenCalledTimes(1);
  });

  it('leaves saved chapters and a lost connection alone, and never fails', async () => {
    const { client, chapter } = make();
    saved.ids = [5];
    await warmChapter(client, 5, screen);
    net.online = false;
    await warmChapter(client, 6, screen);
    expect(chapter).not.toHaveBeenCalled();
    net.online = true;
    chapter.mockRejectedValueOnce(new Error('gone'));
    await expect(warmChapter(client, 6, screen)).resolves.toBeUndefined();
  });

  it('a picture that did not arrive is not called ready', async () => {
    vi.mocked(Image.prefetch).mockResolvedValueOnce(false);
    const { client } = make();
    await warmChapter(client, 5, screen);
    expect(isWarm(`http://s/api/chapters/5/pages/0?v=a&${warmVariant('5:0', 400)}`)).toBe(false);
  });
});
