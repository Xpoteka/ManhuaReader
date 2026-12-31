import { Image } from 'expo-image';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { forgetLoads, showing } from './pictureLoads';
import { forgetWarm, isWarm, refreshWarmedChapter, setWarmPaused, warmChapter, warmedChapter, warmVariant, type WarmScreen } from './warmChapter';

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
  forgetLoads();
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

  it('refreshWarmedChapter updates the cached chapter with newly available slices', async () => {
    const { client } = make();
    await warmChapter(client, 5, screen);
    expect(warmedChapter(client, 5)?.pages[0].slices).toBeUndefined();

    const fresh = {
      ...detail(5),
      series_title: 'Test',
      number: 5,
      title: null,
      label: 'Chapter 5',
      pages: detail(5).pages.map((p) => ({
        ...p,
        height: 4500,
        slices: [
          { kind: 'img' as const, y: 0, h: 2250, slice: 0, url: `${p.url}&slice=0` },
          { kind: 'img' as const, y: 2250, h: 2250, slice: 1, url: `${p.url}&slice=1` },
        ],
      })),
    };
    refreshWarmedChapter(client, fresh);
    expect(warmedChapter(client, 5)?.pages[0].slices).toHaveLength(2);
  });

  it('warms slice URLs for tall sliced pages in paged mode instead of the un-sliced whole page', async () => {
    const tallDetail = {
      ...detail(9),
      pages: [
        {
          index: 0,
          width: 800,
          height: 6000,
          url: '/api/chapters/9/pages/0?v=a',
          slices: [
            { kind: 'img' as const, y: 0, h: 1500, slice: 0, url: '/api/chapters/9/pages/0?v=a&slice=0' },
            { kind: 'gutter' as const, y: 1500, h: 500, color: '#ffffff' },
            { kind: 'img' as const, y: 2000, h: 2000, slice: 1, url: '/api/chapters/9/pages/0?v=a&slice=1' },
            { kind: 'img' as const, y: 4000, h: 2000, slice: 2, url: '/api/chapters/9/pages/0?v=a&slice=2' },
          ],
        },
      ],
    };
    const chapter = vi.fn(async () => tallDetail);
    const client = { token: 'tok', url: (u: string) => `http://s${u}`, imageUrl: (u: string) => `http://s${u}`, chapter } as unknown as Client;

    await warmChapter(client, 9, screen);
    const urls = vi.mocked(Image.prefetch).mock.calls.map(([u]) => String(u));
    expect(urls.map((u) => /slice=(\d+)/.exec(u)?.[1])).toEqual(['0', '1', '2']);
    expect(warmVariant('9:0:s0', 400)).toMatch(/^w=\d+/);
    expect(isWarm(urls[0])).toBe(true);

    // Repeat call asks for nothing twice
    vi.mocked(Image.prefetch).mockClear();
    await warmChapter(client, 9, screen);
    expect(vi.mocked(Image.prefetch)).not.toHaveBeenCalled();
  });

  it('does not start when paused for an open reader, and resumes once unpaused', async () => {
    const { client, chapter } = make();
    setWarmPaused(true);
    await warmChapter(client, 5, screen);
    expect(chapter).not.toHaveBeenCalled();
    expect(vi.mocked(Image.prefetch)).not.toHaveBeenCalled();

    setWarmPaused(false);
    await warmChapter(client, 5, screen);
    expect(chapter).toHaveBeenCalledTimes(1);
    expect(prefetched()).toEqual(['0', '1', '2']);
  });

  it('stops mid-loop when the reader opens and releases unstarted pages from busy so they can warm later', async () => {
    const { client } = make();
    let resolveFirst!: (ok: boolean) => void;
    vi.mocked(Image.prefetch).mockImplementationOnce(() => new Promise<boolean>((r) => (resolveFirst = r)));

    const warming = warmChapter(client, 5, screen);
    // Wait until page 0 prefetch is in flight
    await vi.waitFor(() => expect(vi.mocked(Image.prefetch)).toHaveBeenCalledTimes(1));

    // Reader opens mid-loop before page 0 resolves
    setWarmPaused(true);
    resolveFirst(true);
    await warming;

    // Only page 0 was fetched; pages 1 & 2 were never started
    expect(prefetched()).toEqual(['0']);

    // Once reader closes, pages 1 & 2 are NOT stuck in busy and warm cleanly
    setWarmPaused(false);
    vi.mocked(Image.prefetch).mockClear();
    await warmChapter(client, 5, screen);
    expect(prefetched()).toEqual(['1', '2']);
  });

  it('yields mid-loop when a visible reader page starts loading (anyShowing)', async () => {
    const { client } = make();
    let resolveFirst!: (ok: boolean) => void;
    vi.mocked(Image.prefetch).mockImplementationOnce(() => new Promise<boolean>((r) => (resolveFirst = r)));

    const warming = warmChapter(client, 5, screen);
    await vi.waitFor(() => expect(vi.mocked(Image.prefetch)).toHaveBeenCalledTimes(1));

    const release = showing('http://s/api/chapters/99/pages/0?v=a');
    resolveFirst(true);
    await warming;
    expect(prefetched()).toEqual(['0']);

    release();
    vi.mocked(Image.prefetch).mockClear();
    await warmChapter(client, 5, screen);
    expect(prefetched()).toEqual(['1', '2']);
  });
});
