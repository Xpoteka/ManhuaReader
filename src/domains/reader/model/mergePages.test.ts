import { describe, expect, it } from 'vitest';

import { itemGap, offsets, stripItemHeight, stripItems } from './layout';
import {
  COLD_CURRENT_SLICE_REFRESH_MS,
  COLD_SLICE_REFRESH_MS,
  coldSliceRefreshMs,
  hasUnslicedTallPages,
  mergePages,
  mergeRemoteChapter,
  parsePageItemKey,
  SLICE_MIN_HEIGHT,
} from './mergePages';
import type { ChapterDetail, Page, PageSlice } from './types';

const makeSlices = (chId: number, idx: number): PageSlice[] => [
  { kind: 'img', y: 0, h: 1500, slice: 0, url: `/api/chapters/${chId}/pages/${idx}?v=v1&slice=0`, thumbhash: `th-${idx}-0` },
  { kind: 'gutter', y: 1500, h: 400, color: '#ffffff' },
  { kind: 'img', y: 1900, h: 1500, slice: 1, url: `/api/chapters/${chId}/pages/${idx}?v=v1&slice=1`, thumbhash: `th-${idx}-1` },
];

const makePage = (index: number, overrides: Partial<Page> = {}): Page => ({
  index,
  width: 800,
  height: 3400,
  url: `/api/chapters/1/pages/${index}?v=v1`,
  ...overrides,
});

const makeChapter = (pages: Page[], overrides: Partial<ChapterDetail> = {}): ChapterDetail => ({
  id: 1,
  series_id: 10,
  series_title: 'Test',
  series_type: 'Manhwa',
  number: 1,
  title: null,
  label: 'Chapter 1',
  version: 'v1',
  pages,
  prev: null,
  next: null,
  progress: null,
  ...overrides,
});

describe('mergePages', () => {
  it('adopts slices, unknown dimensions, and thumbhash strictly after afterPage while keeping pages at or before afterPage layout-stable', () => {
    const current = [
      makePage(0, { width: null, height: null }),
      makePage(1),
      makePage(2, { width: null, height: null }),
      makePage(3),
    ];
    const remote = [
      makePage(0, { width: 800, height: 3400, thumbhash: 'th0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 'th1', slices: makeSlices(1, 1) }),
      makePage(2, { width: 800, height: 3400, thumbhash: 'th2', slices: makeSlices(1, 2) }),
      makePage(3, { thumbhash: 'th3', slices: makeSlices(1, 3) }),
    ];

    const merged = mergePages(current, remote, 1);

    // Pages 0 and 1 (<= afterPage): keep width/height/slices untouched, but adopt missing thumbhash
    expect(merged[0]).toEqual({ ...current[0], thumbhash: 'th0' });
    expect(merged[0].slices).toBeUndefined();
    expect(merged[0].width).toBeNull();
    expect(merged[1]).toEqual({ ...current[1], thumbhash: 'th1' });
    expect(merged[1].slices).toBeUndefined();

    // Pages 2 and 3 (> afterPage): adopt slices, dimensions, and thumbhash
    expect(merged[2]).toEqual(remote[2]);
    expect(merged[3]).toEqual(remote[3]);
  });

  it('preserves existing thumbhash and referential identity when nothing changes', () => {
    const current = [
      makePage(0, { thumbhash: 'existing-0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 'existing-1', slices: makeSlices(1, 1) }),
    ];
    const remote = [
      makePage(0, { thumbhash: 'other-0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 'other-1', slices: makeSlices(1, 1) }),
    ];

    const merged = mergePages(current, remote, 0);
    expect(merged).toBe(current);
    expect(merged[0]).toBe(current[0]);
    expect(merged[1]).toBe(current[1]);
  });

  it('drops removed slices at or after afterPage when loadedPages is omitted, keeping earlier pages untouched', () => {
    const current = [
      makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) }),
      makePage(2, { thumbhash: 't2', slices: makeSlices(1, 2) }),
    ];
    const remote = [makePage(0, { thumbhash: 't0' }), makePage(1, { thumbhash: 't1' }), makePage(2, { thumbhash: 't2' })];

    const merged = mergePages(current, remote, 1);
    // Page 0 (< afterPage) keeps its existing slices when caller did not provide loadedPages
    expect(merged[0]).toBe(current[0]);
    expect(merged[0].slices).toBeDefined();
    // Page 1 (=== afterPage) and page 2 (> afterPage) drop removed slices
    expect(merged[1].slices).toBeUndefined();
    expect(merged[2].slices).toBeUndefined();
  });

  it('drops removed slices on unloaded current and earlier pages while keeping already-loaded pages untouched', () => {
    const current = [
      makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) }),
      makePage(2, { thumbhash: 't2', slices: makeSlices(1, 2) }),
      makePage(3, { thumbhash: 't3', slices: makeSlices(1, 3) }),
    ];
    const remote = [
      makePage(0, { thumbhash: 't0' }),
      makePage(1, { thumbhash: 't1' }),
      makePage(2, { thumbhash: 't2' }),
      makePage(3, { thumbhash: 't3' }),
    ];

    // Page 0 loaded; pages 1 (earlier) and 2 (current) unloaded; page 3 upcoming
    const merged = mergePages(current, remote, 2, new Set([0]));
    expect(merged[0]).toBe(current[0]);
    expect(merged[0].slices).toBeDefined();
    expect(merged[1].slices).toBeUndefined();
    expect(merged[2].slices).toBeUndefined();
    expect(merged[3].slices).toBeUndefined();

    // Already-loaded current page keeps its slices; upcoming page still drops removed slices
    const loadedCurrent = mergePages(current, remote, 1, new Set([0, 1, 2]));
    expect(loadedCurrent[0]).toBe(current[0]);
    expect(loadedCurrent[1]).toBe(current[1]);
    expect(loadedCurrent[2].slices).toBeUndefined();
    expect(loadedCurrent[3].slices).toBeUndefined();
  });

  it('adopts NEW slices and unknown dimensions on unloaded afterPage when loadedPages omits it, while keeping earlier, loaded, and untracked pages untouched', () => {
    const current = [
      makePage(0, { width: null, height: null }),
      makePage(1, { width: null, height: null }),
      makePage(2, { width: null, height: null }),
    ];
    const remote = [
      makePage(0, { width: 800, height: 3400, thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { width: 800, height: 3400, thumbhash: 't1', slices: makeSlices(1, 1) }),
      makePage(2, { width: 800, height: 3400, thumbhash: 't2', slices: makeSlices(1, 2) }),
    ];

    // Unloaded current page (afterPage = 1 not in loadedPages): page 1 upgrades, page 0 (< afterPage) stays layout-stable
    const unloadedCurrent = mergePages(current, remote, 1, new Set([0]));
    expect(unloadedCurrent[0]).toEqual({ ...current[0], thumbhash: 't0' });
    expect(unloadedCurrent[0].slices).toBeUndefined();
    expect(unloadedCurrent[1]).toEqual(remote[1]);
    expect(unloadedCurrent[2]).toEqual(remote[2]);

    // Empty loadedPages: page 0 (< afterPage) still stays layout-stable even though unloaded; page 1 (=== afterPage) upgrades
    const noneLoaded = mergePages(current, remote, 1, new Set());
    expect(noneLoaded[0]).toEqual({ ...current[0], thumbhash: 't0' });
    expect(noneLoaded[0].slices).toBeUndefined();
    expect(noneLoaded[1]).toEqual(remote[1]);
    expect(noneLoaded[2]).toEqual(remote[2]);

    // Already-loaded current page (afterPage = 1 in loadedPages): page 1 stays untouched, page 2 (> afterPage) upgrades
    const loadedCurrent = mergePages(current, remote, 1, new Set([1]));
    expect(loadedCurrent[0]).toEqual({ ...current[0], thumbhash: 't0' });
    expect(loadedCurrent[1]).toEqual({ ...current[1], thumbhash: 't1' });
    expect(loadedCurrent[1].slices).toBeUndefined();
    expect(loadedCurrent[2]).toEqual(remote[2]);

    // loadedPages omitted: page 1 stays untouched (backward-safe default)
    const withoutTracking = mergePages(current, remote, 1);
    expect(withoutTracking[0]).toEqual({ ...current[0], thumbhash: 't0' });
    expect(withoutTracking[1]).toEqual({ ...current[1], thumbhash: 't1' });
    expect(withoutTracking[1].slices).toBeUndefined();
    expect(withoutTracking[2]).toEqual(remote[2]);
  });

  it('keeps VerticalReader tops identical up to an unloaded current page when it adopts slices', () => {
    const current = [makePage(0), makePage(1), makePage(2)];
    const remote = [
      makePage(0, { slices: makeSlices(1, 0) }),
      makePage(1, { slices: makeSlices(1, 1) }),
      makePage(2, { slices: makeSlices(1, 2) }),
    ];

    const beforeItems = stripItems([{ id: 1, pages: current }]);
    const merged = mergePages(current, remote, 1, new Set([0]));
    const afterItems = stripItems([{ id: 1, pages: merged }]);

    const computeTops = (its: typeof beforeItems) => {
      const heights = its.map((it) => (it.kind === 'end' ? 420 : stripItemHeight(it, 400)));
      const gaps = its.map((it) => itemGap(it, 8));
      return offsets(heights, 8, gaps);
    };
    // Page 0 stayed unsliced; page 1 expanded at index 1 with the exact same top offset (zero scroll jump)
    expect(computeTops(beforeItems).slice(0, 2)).toEqual(computeTops(afterItems).slice(0, 2));
    expect(merged[0].slices).toBeUndefined();
    expect(merged[1].slices).toEqual(remote[1].slices);
  });

  it('does not change layout on any page when afterPage is Infinity (user already in a later segment)', () => {
    const current = [makePage(0), makePage(1, { thumbhash: 't1' })];
    const remote = [
      makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) }),
    ];

    const merged = mergePages(current, remote, Number.POSITIVE_INFINITY);
    expect(merged[0].slices).toBeUndefined();
    expect(merged[0].thumbhash).toBe('t0');
    expect(merged[1]).toBe(current[1]);
  });

  it('keeps VerticalReader tops identical up to the current item when merging slices into upcoming pages', () => {
    const current = [
      makePage(0, { slices: makeSlices(1, 0) }),
      makePage(1),
      makePage(2),
    ];
    const remote = [
      makePage(0, { slices: makeSlices(1, 0) }),
      makePage(1, { slices: makeSlices(1, 1) }),
      makePage(2, { slices: makeSlices(1, 2) }),
    ];

    const beforeItems = stripItems([{ id: 1, pages: current }]);
    const merged = mergePages(current, remote, 0);
    const afterItems = stripItems([{ id: 1, pages: merged }]);

    const computeTops = (its: typeof beforeItems) => {
      const heights = its.map((it) => (it.kind === 'end' ? 420 : stripItemHeight(it, 400)));
      const gaps = its.map((it) => itemGap(it, 8));
      return offsets(heights, 8, gaps);
    };
    const beforeTops = computeTops(beforeItems);
    const afterTops = computeTops(afterItems);

    // Page 0 expanded into 3 items (indices 0, 1, 2); all tops through index 2 (and even index 3, top of page 1) stay identical
    const upTo = 3; // place.current.index = 2 -> upTo = 3
    expect(beforeTops.slice(0, upTo)).toEqual(afterTops.slice(0, upTo));
    expect(afterItems.length).toBeGreaterThan(beforeItems.length);
  });
});

describe('mergeRemoteChapter', () => {
  it('keeps offline pages untouched and updates only metadata', () => {
    const current = makeChapter([makePage(0, { url: 'file:///offline/0.jpg' }), makePage(1, { url: 'file:///offline/1.jpg' })], {
      version: 'old',
      next: null,
    });
    const remote = makeChapter([makePage(0, { slices: makeSlices(1, 0) }), makePage(1, { slices: makeSlices(1, 1) })], {
      version: 'new',
      next: { id: 2, number: 2, title: null, label: 'Chapter 2', progress: null },
    });

    const merged = mergeRemoteChapter(current, remote, { offline: true, afterPage: 0 });
    expect(merged.pages).toBe(current.pages);
    expect(merged.next).toEqual(remote.next);
    expect(merged.version).toBe('old');
  });

  it('replaces the entire online chapter when version changed', () => {
    const current = makeChapter([makePage(0)], { version: 'v1' });
    const remote = makeChapter([makePage(0, { slices: makeSlices(1, 0) }), makePage(1)], { version: 'v2' });

    const merged = mergeRemoteChapter(current, remote, { offline: false, afterPage: 0 });
    expect(merged).toBe(remote);
  });

  it('merges upcoming pages and refreshes neighbours/progress when online version matches', () => {
    const current = makeChapter([makePage(0), makePage(1)], { version: 'v1', next: null });
    const remote = makeChapter(
      [makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }), makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) })],
      { version: 'v1', next: { id: 2, number: 2, title: null, label: 'Chapter 2', progress: null } },
    );

    const merged = mergeRemoteChapter(current, remote, { offline: false, afterPage: 0 });
    expect(merged.pages[0].slices).toBeUndefined();
    expect(merged.pages[0].thumbhash).toBe('t0');
    expect(merged.pages[1].slices).toEqual(remote.pages[1].slices);
    expect(merged.next).toEqual(remote.next);
  });

  it('passes loadedPages through so unloaded current/earlier pages drop removed slices while loaded pages stay intact', () => {
    const current = makeChapter([
      makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) }),
      makePage(2, { thumbhash: 't2', slices: makeSlices(1, 2) }),
    ]);
    const remote = makeChapter([
      makePage(0, { thumbhash: 't0' }),
      makePage(1, { thumbhash: 't1' }),
      makePage(2, { thumbhash: 't2' }),
    ]);

    const merged = mergeRemoteChapter(current, remote, {
      offline: false,
      afterPage: 2,
      loadedPages: new Set([0]),
    });
    expect(merged.pages[0]).toBe(current.pages[0]);
    expect(merged.pages[0].slices).toBeDefined();
    expect(merged.pages[1].slices).toBeUndefined();
    expect(merged.pages[2].slices).toBeUndefined();
  });
});

describe('hasUnslicedTallPages', () => {
  it('exposes expected threshold and cold refresh delay constants', () => {
    expect(SLICE_MIN_HEIGHT).toBe(2_200);
    expect(COLD_SLICE_REFRESH_MS).toBe(3_500);
    expect(COLD_CURRENT_SLICE_REFRESH_MS).toBe(2_000);
  });

  it('chooses shorter cold-open refresh delay when the opening page itself is tall and lacks slices', () => {
    const ch = makeChapter([
      makePage(0, { height: 3400, slices: makeSlices(1, 0) }),
      makePage(1, { height: 3400 }),
      makePage(2, { height: 1400 }),
      makePage(3, { height: 2200 }),
      makePage(4, { height: null }),
      makePage(5, { height: 3400, slices: [makeSlices(1, 5)[0]] }),
    ]);
    expect(coldSliceRefreshMs(ch, 0)).toBe(COLD_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 1)).toBe(COLD_CURRENT_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 2)).toBe(COLD_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 3)).toBe(COLD_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 4)).toBe(COLD_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 5)).toBe(COLD_CURRENT_SLICE_REFRESH_MS);
    expect(coldSliceRefreshMs(ch, 99)).toBe(COLD_SLICE_REFRESH_MS);
  });

  it('returns true when any page exceeds SLICE_MIN_HEIGHT without multi-slice metadata', () => {
    expect(hasUnslicedTallPages(makeChapter([makePage(0, { height: 2201 })]))).toBe(true);
    expect(
      hasUnslicedTallPages(
        makeChapter([
          makePage(0, { height: 9000, slices: makeSlices(1, 0) }),
          makePage(1, { height: 9000, slices: [makeSlices(1, 1)[0]] }), // 1-element slices is not sliced
        ]),
      ),
    ).toBe(true);
  });

  it('returns false when all tall pages are already sliced, short (<= 2200), or missing height', () => {
    expect(hasUnslicedTallPages(makeChapter([]))).toBe(false);
    expect(hasUnslicedTallPages(makeChapter([makePage(0, { height: 2200 }), makePage(1, { height: 1400 })]))).toBe(false);
    expect(hasUnslicedTallPages(makeChapter([makePage(0, { width: null, height: null })]))).toBe(false);
    expect(
      hasUnslicedTallPages(
        makeChapter([
          makePage(0, { height: 9000, slices: makeSlices(1, 0) }),
          makePage(1, { height: 2200 }),
          makePage(2, { height: null }),
        ]),
      ),
    ).toBe(false);
  });
});

describe('parsePageItemKey', () => {
  it('parses whole-page and slice item keys into chapterId and 0-based page index', () => {
    expect(parsePageItemKey('42:0')).toEqual({ chapterId: 42, page: 0 });
    expect(parsePageItemKey('0:5')).toEqual({ chapterId: 0, page: 5 });
    expect(parsePageItemKey('42:3:s0')).toEqual({ chapterId: 42, page: 3 });
    expect(parsePageItemKey('42:12:s15')).toEqual({ chapterId: 42, page: 12 });
  });

  it('returns null for non-page or malformed keys', () => {
    expect(parsePageItemKey('42:end')).toBeNull();
    expect(parsePageItemKey('42:3:g1')).toBeNull();
    expect(parsePageItemKey('')).toBeNull();
    expect(parsePageItemKey('bad')).toBeNull();
    expect(parsePageItemKey('42:3:s')).toBeNull();
    expect(parsePageItemKey('42:3:s0:extra')).toBeNull();
    expect(parsePageItemKey('-1:0')).toBeNull();
  });
});
