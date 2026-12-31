import { describe, expect, it } from 'vitest';

import { itemGap, offsets, stripItemHeight, stripItems } from './layout';
import { mergePages, mergeRemoteChapter } from './mergePages';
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

  it('drops stale slices on upcoming pages when remote stripped them (e.g. un-croppable MIME or disabled shrinker)', () => {
    const current = [
      makePage(0, { thumbhash: 't0', slices: makeSlices(1, 0) }),
      makePage(1, { thumbhash: 't1', slices: makeSlices(1, 1) }),
    ];
    const remote = [makePage(0, { thumbhash: 't0' }), makePage(1, { thumbhash: 't1' })];

    const merged = mergePages(current, remote, 0);
    // Page 0 (<= afterPage) keeps its existing slices so on-screen layout does not jump
    expect(merged[0]).toBe(current[0]);
    expect(merged[0].slices).toBeDefined();
    // Page 1 (> afterPage) drops stale slices
    expect(merged[1].slices).toBeUndefined();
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
});
