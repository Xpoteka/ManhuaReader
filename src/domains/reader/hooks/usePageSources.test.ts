// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { Image } from 'expo-image';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { resetConnection } from '@/shared/lib/connection';
import { stripItems } from '../model/layout';
import type { ChapterDetail, Page, PageSlice } from '../model/types';
import { forgetLoads } from '../services/pictureLoads';
import { forgetWarm } from '../services/warmChapter';
import { createReadingPlace } from './readingPlace';
import { usePageSources } from './usePageSources';

const makeClient = (): Client =>
  ({
    token: 'tok',
    url: (u: string) => `http://s${u}`,
    imageUrl: (u: string) => `http://s${u}`,
  }) as unknown as Client;

const makeSlices = (chId: number, pageIdx: number, count: number, sliceH = 1500): PageSlice[] => {
  const out: PageSlice[] = [];
  for (let s = 0; s < count; s++) {
    out.push({
      kind: 'img',
      y: s * sliceH,
      h: sliceH,
      slice: s,
      url: `/api/chapters/${chId}/pages/${pageIdx}?v=a&slice=${s}`,
    });
  }
  return out;
};

const makeChapter = (id: number, pages: Page[]): ChapterDetail => ({
  id,
  series_id: 1,
  series_title: 'Test',
  series_type: 'Manhwa',
  number: id,
  title: null,
  label: `Chapter ${id}`,
  version: 'a',
  pages,
  prev: null,
  next: null,
  progress: null,
});

const prefetchedUrls = () => vi.mocked(Image.prefetch).mock.calls.map(([u]) => String(u));
const settle = async (ms = 40) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  resetConnection();
  forgetLoads();
  forgetWarm();
  vi.mocked(Image.prefetch).mockImplementation(async () => true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(Image.prefetch).mockImplementation(async () => true);
});

describe('usePageSources', () => {
  it('prefetches slice URLs for tall sliced pages in PagedReader and matches loadedKeys by slice key', async () => {
    const client = makeClient();
    const pages: Page[] = [
      { index: 0, width: 800, height: 1200, url: '/api/chapters/1/pages/0?v=a' },
      {
        index: 1,
        width: 800,
        height: 4900,
        url: '/api/chapters/1/pages/1?v=a',
        slices: [
          { kind: 'img', y: 0, h: 1500, slice: 0, url: '/api/chapters/1/pages/1?v=a&slice=0' },
          { kind: 'gutter', y: 1500, h: 400, color: '#ffffff' },
          { kind: 'img', y: 1900, h: 1500, slice: 1, url: '/api/chapters/1/pages/1?v=a&slice=1' },
          { kind: 'img', y: 3400, h: 1500, slice: 2, url: '/api/chapters/1/pages/1?v=a&slice=2' },
        ],
      },
      { index: 2, width: 800, height: 1200, url: '/api/chapters/1/pages/2?v=a' },
    ];
    const segs = [{ chapter: makeChapter(1, pages), offline: false }];
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: false },
    );
    const place = createReadingPlace({ seg: 0, page: 0 });

    // Defer prefetch completion so we can inspect the exact URLs dispatched before they settle
    const resolvers = new Map<string, (ok: boolean) => void>();
    vi.mocked(Image.prefetch).mockImplementation((u) => new Promise((r) => resolvers.set(String(u), r)));

    const { result, unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );

    // Must prefetch slice URLs of page 1 (NOT the un-sliced whole page /pages/1?v=a&w=...)
    const firstBatch = prefetchedUrls();
    expect(firstBatch.length).toBeGreaterThan(0);
    expect(firstBatch.some((u) => u.includes('pages/1?v=a&slice=0'))).toBe(true);
    expect(firstBatch.some((u) => u.includes('pages/1?v=a&slice=1'))).toBe(true);
    expect(firstBatch.some((u) => u.includes('pages/1?v=a&slice=2'))).toBe(true);
    expect(firstBatch.some((u) => /pages\/1\?v=a(&w=|$)/.test(u))).toBe(false);

    // sliceSource returns the exact URI that was prefetched
    const tallItem = items[1] as Extract<(typeof items)[number], { kind: 'page' }>;
    const imgSlice0 = pages[1].slices![0] as Extract<PageSlice, { kind: 'img' }>;
    expect(result.current.sliceSource(tallItem, imgSlice0).uri).toBe(firstBatch[0]);

    unmount();
  });

  it('tracks onPageLoaded(`${key}:s${slice}`) in loadedKeys so loaded slices are skipped and counted in cachedPxAhead', async () => {
    const client = makeClient();
    // 20 slices of 3000px each -> 1500pt each at shownPoints=400 -> 30,000pt total (~120s each page -> 2 pages > 180s SLEEP)
    const hugeSlices = (pageIdx: number) => makeSlices(1, pageIdx, 20, 3000);
    const pages: Page[] = [
      { index: 0, width: 800, height: 1200, url: '/api/chapters/1/pages/0?v=a' },
      { index: 1, width: 800, height: 60000, url: '/api/chapters/1/pages/1?v=a', slices: hugeSlices(1) },
      { index: 2, width: 800, height: 60000, url: '/api/chapters/1/pages/2?v=a', slices: hugeSlices(2) },
      { index: 3, width: 800, height: 1200, url: '/api/chapters/1/pages/3?v=a' },
    ];
    const segs = [{ chapter: makeChapter(1, pages), offline: false }];
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: false },
    );
    // Start at page 3 (end of chapter) so nothing ahead is prefetched yet
    const place = createReadingPlace({ seg: 0, page: 3 });

    const { result, unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );
    await settle();
    vi.mocked(Image.prefetch).mockClear();

    // Mark every slice of page 1 (30,000pt = 120s) and page 2 (30,000pt = 120s; total 240s >= 180s SLEEP) as loaded
    act(() => {
      for (let s = 0; s < 20; s++) {
        result.current.onPageLoaded(`1:1:s${s}`);
        result.current.onPageLoaded(`1:2:s${s}`);
      }
      place.set({ seg: 0, page: 0 });
    });
    await settle();

    // Because all slices of pages 1 and 2 are counted via `${key}:s${slice}`, buffer is 240s >= 180s -> SLEEP (no page 1, 2, or 3 fetch)
    expect(prefetchedUrls()).toEqual([]);

    // Also verify partial slice loads: when s0 is already loaded on a 3-slice page, only s1 and s2 are prefetched
    unmount();
    forgetLoads();
    const pages2: Page[] = [
      { index: 0, width: 800, height: 1200, url: '/api/chapters/7/pages/0?v=a' },
      { index: 1, width: 800, height: 4500, url: '/api/chapters/7/pages/1?v=a', slices: makeSlices(7, 1, 3) },
    ];
    const segs2 = [{ chapter: makeChapter(7, pages2), offline: false }];
    const items2 = stripItems(
      segs2.map((s) => s.chapter),
      { expandSlices: false },
    );
    const place2 = createReadingPlace({ seg: 0, page: 1 });
    const h2 = renderHook(() =>
      usePageSources({ client, segs: segs2, items: items2, shownPoints: 400, viewportHeight: 800, place: place2 }),
    );
    await settle();
    vi.mocked(Image.prefetch).mockClear();

    act(() => {
      h2.result.current.onPageLoaded('7:1:s0');
      place2.set({ seg: 0, page: 0 });
    });
    await settle();

    const fetched = prefetchedUrls();
    expect(fetched.some((u) => u.includes('slice=0'))).toBe(false);
    expect(fetched.some((u) => u.includes('slice=1'))).toBe(true);
    expect(fetched.some((u) => u.includes('slice=2'))).toBe(true);
    h2.unmount();
  });

  it('prefetches whole page URL for non-tall sliced pages in PagedReader (matching isTall)', async () => {
    const client = makeClient();
    const pages: Page[] = [
      { index: 0, width: 800, height: 1200, url: '/api/chapters/1/pages/0?v=a' },
      {
        index: 1,
        width: 1600,
        height: 2400, // ratio 1.5 < 2.5 -> NOT tall in PagedReader even though server returned slices
        url: '/api/chapters/1/pages/1?v=a',
        slices: makeSlices(1, 1, 2, 1200),
      },
    ];
    const segs = [{ chapter: makeChapter(1, pages), offline: false }];
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: false },
    );
    const place = createReadingPlace({ seg: 0, page: 0 });

    const { unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );

    const urls = prefetchedUrls();
    expect(urls.length).toBe(1);
    expect(urls[0]).toMatch(/pages\/1\?v=a/);
    expect(urls[0]).not.toContain('slice=');
    unmount();
  });

  it('resets readingItem on backward scroll within a page and backward scrub to an earlier page', async () => {
    const client = makeClient();
    const pages: Page[] = [
      { index: 0, width: 800, height: 4500, url: '/api/chapters/1/pages/0?v=a', slices: makeSlices(1, 0, 3) },
      { index: 1, width: 800, height: 4500, url: '/api/chapters/1/pages/1?v=a', slices: makeSlices(1, 1, 3) },
      { index: 2, width: 800, height: 4500, url: '/api/chapters/1/pages/2?v=a', slices: makeSlices(1, 2, 3) },
      { index: 3, width: 800, height: 4500, url: '/api/chapters/1/pages/3?v=a', slices: makeSlices(1, 3, 3) },
    ];
    const segs = [{ chapter: makeChapter(1, pages), offline: false }];
    // Vertical mode: 12 page slice items (0..11) + end (12)
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: true },
    );
    // Start at page 2, slice 0 (item index 6) so pages 0 and 1 have NEVER been prefetched
    const place = createReadingPlace({ seg: 0, page: 2 });

    const { result, unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );
    await settle();

    // Advance within page 2 to slice 2 (item index 8)
    act(() => result.current.onReading(8));
    await settle();

    // Now scrub BACKWARD to page 0 (item index 0) via place.set without calling onReading first!
    // Previously Math.max(0, 8) stayed stuck at 8 and never prefetched page 0 slices 1, 2 or page 1 slices!
    vi.mocked(Image.prefetch).mockClear();
    act(() => place.set({ seg: 0, page: 0 }));
    await settle();

    const afterScrub = prefetchedUrls();
    expect(afterScrub.some((u) => u.includes('pages/0?v=a&slice=1'))).toBe(true);
    expect(afterScrub.some((u) => u.includes('pages/0?v=a&slice=2'))).toBe(true);
    expect(afterScrub.some((u) => u.includes('pages/1?v=a&slice=0'))).toBe(true);

    // Also verify backward scroll WITHIN a sliced page (page 0 slice 2 -> slice 0) when slice 1 hasn't been fetched yet
    unmount();
  });

  it('tracks backward scroll within the same sliced page via onReading', async () => {
    const client = makeClient();
    const pages: Page[] = [
      { index: 0, width: 800, height: 6000, url: '/api/chapters/2/pages/0?v=a', slices: makeSlices(2, 0, 4) },
      { index: 1, width: 800, height: 1500, url: '/api/chapters/2/pages/1?v=a' },
    ];
    const segs = [{ chapter: makeChapter(2, pages), offline: false }];
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: true },
    );

    // Mount at page 1 (index 4) so page 0 slices 0..3 are untouched, then move to page 0 slice 2, then scroll UP to page 0 slice 0
    const place = createReadingPlace({ seg: 0, page: 1 });
    const { result, unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );
    await settle();
    vi.mocked(Image.prefetch).mockClear();

    // Jump to page 0 slice 2 (index 2): should prefetch slice 3 (index 3), NOT slice 1
    act(() => {
      result.current.onReading(2);
      place.set({ seg: 0, page: 0 });
    });
    await settle();
    expect(prefetchedUrls().some((u) => u.includes('pages/0?v=a&slice=3'))).toBe(true);
    expect(prefetchedUrls().some((u) => u.includes('pages/0?v=a&slice=1'))).toBe(false);

    // Now scroll UP within page 0 from slice 2 to slice 0 (index 0): must now prefetch slices 1 and 2!
    vi.mocked(Image.prefetch).mockClear();
    act(() => result.current.onReading(0));
    await settle();
    expect(prefetchedUrls().some((u) => u.includes('pages/0?v=a&slice=1'))).toBe(true);
    expect(prefetchedUrls().some((u) => u.includes('pages/0?v=a&slice=2'))).toBe(true);

    unmount();
  });

  it('skips already-warmed paged slices and only prefetches remaining slices', async () => {
    const client = makeClient();
    const tallPage: Page = {
      index: 1,
      width: 800,
      height: 4500,
      url: '/api/chapters/8/pages/1?v=a',
      slices: makeSlices(8, 1, 3),
    };
    const pages: Page[] = [{ index: 0, width: 800, height: 1200, url: '/api/chapters/8/pages/0?v=a' }, tallPage];
    const segs = [{ chapter: makeChapter(8, pages), offline: false }];
    const items = stripItems(
      segs.map((s) => s.chapter),
      { expandSlices: false },
    );

    // Pre-warm chapter 8 starting at page 1 in paged mode (warms slices 0, 1, 2)
    const warmClient = {
      ...client,
      chapter: vi.fn(async () => ({ ...segs[0].chapter, progress: { page: 1, offset: 0, pages: 2, completed: false, updated_at: null } })),
    } as unknown as Client;
    const { warmChapter } = await import('../services/warmChapter');
    await warmChapter(warmClient, 8, { width: 400, height: 800, mode: () => 'paged' });
    vi.mocked(Image.prefetch).mockClear();

    // Open at page 0: all slices of page 1 are already warm -> must not re-prefetch them
    const place = createReadingPlace({ seg: 0, page: 0 });
    const { unmount } = renderHook(() =>
      usePageSources({ client, segs, items, shownPoints: 400, viewportHeight: 800, place }),
    );
    await settle();
    expect(prefetchedUrls()).toEqual([]);
    unmount();
  });
});
