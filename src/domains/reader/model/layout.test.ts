import { expect, test } from 'vitest';

import {
  endOf,
  fitContain,
  fromPageProgress,
  chaptersToDrop,
  gridColumns,
  holdsPictures,
  isTall,
  itemAt,
  itemGap,
  itemOf,
  offsets,
  pagedSlices,
  pageHeight,
  placeAfterDrop,
  placeIn,
  readerWindow,
  resolveReadingItem,
  scrollFor,
  segEndsOf,
  startPage,
  startPlace,
  stripItemHeight,
  stripItems,
  tapZone,
  toPageProgress,
} from './layout';

test('page heights follow the image ratio, with a fallback', () => {
  expect(pageHeight({ width: 800, height: 2000 }, 400)).toBe(1000);
  expect(pageHeight({ width: null, height: null }, 400)).toBe(580);
});

test('offsets, the place on screen and back', () => {
  const heights = [1000, 500, 800];
  const tops = offsets(heights, 10);
  expect(tops).toEqual([0, 1010, 1520, 2320]);
  expect(placeIn(tops, heights, 0, 600)).toEqual({ index: 0, offset: 0, reading: 0, seen: -1 });
  // 90% into page 1 at the top; a third of the screen down is page 2; the end of page 1 is on screen
  expect(placeIn(tops, heights, 900, 600)).toEqual({ index: 0, offset: 0.9, reading: 1, seen: 0 });
  expect(placeIn(tops, heights, 1300, 600)).toEqual({ index: 1, offset: 0.58, reading: 1, seen: 1 });
  expect(placeIn(tops, heights, 1720, 600)).toEqual({ index: 2, offset: 0.25, reading: 2, seen: 2 }); // the bottom
  // the place gives the same scroll position back, also on a screen of another width (heights scale)
  expect(scrollFor(tops, heights, 1, 0.58)).toBe(1300);
  const wider = [2000, 1000, 1600];
  expect(scrollFor(offsets(wider, 10), wider, 1, 0.58)).toBe(2010 + 580);
  expect(scrollFor(tops, heights, 9, 0.5)).toBe(1920); // a place past the end: the last item
  expect(itemAt([0], 0)).toBe(0);
});

test('the strip: pages of each chapter, each followed by its end', () => {
  const page = (i: number) => ({ index: i, width: 100, height: 200, url: `/p/${i}` });
  const items = stripItems([
    { id: 7, pages: [page(0), page(1)] },
    { id: 8, pages: [page(0)] },
  ]);
  expect(items.map((it) => it.key)).toEqual(['7:0', '7:1', '7:end', '8:0', '8:end']);
  expect(itemOf(items, 1, 0)).toBe(3);
  expect(itemOf(items, 0, 5)).toBe(0); // no such page: the chapter's start
  expect(endOf(items, 0)).toBe(2);
  expect(endOf(items, 1)).toBe(4);
  expect(segEndsOf(items, 2)).toEqual([2, 4]);
});

test('long pages scroll inside a page in paged mode, ordinary ones fit', () => {
  expect(isTall({ width: 800, height: 1200 }, 800, 800)).toBe(false); // a manga page
  expect(isTall({ width: 720, height: 1800 }, 412, 915)).toBe(false); // fits a phone well enough
  expect(isTall({ width: 720, height: 1800 }, 800, 800)).toBe(true); // a sliver on a laptop
  expect(isTall({ width: 600, height: 9000 }, 412, 915)).toBe(true);
  expect(isTall({ width: null, height: null }, 412, 915)).toBe(false);
});

test('where a chapter opens', () => {
  expect(startPlace({ page: 2, offset: 0.4 }, 5)).toEqual({ page: 2, offset: 0.4 });
  expect(startPlace({ page: 2, offset: null }, 5)).toEqual({ page: 2, offset: 0 }); // saved by an older app
  expect(startPlace({ page: 4, offset: 0.9, completed: true }, 5)).toEqual({ page: 0, offset: 0 }); // finished: from the start
  expect(startPlace({ page: 9, offset: 0.5 }, 5)).toEqual({ page: 4, offset: 0 }); // fewer pages now
  expect(startPlace(null, 5)).toEqual({ page: 0, offset: 0 });
});

test('tap zones, mirrored for right to left', () => {
  expect(tapZone(10, 100)).toBe('prev');
  expect(tapZone(50, 100)).toBe('menu');
  expect(tapZone(90, 100)).toBe('next');
  expect(tapZone(10, 100, true)).toBe('next');
  expect(tapZone(90, 100, true)).toBe('prev');
});

test('contain fit', () => {
  expect(fitContain(800, 1200, 400, 400)).toEqual({ width: 267, height: 400 });
  expect(fitContain(null, null, 400, 300)).toEqual({ width: 400, height: 300 });
});

test('start page', () => {
  expect(startPage(5, 10)).toBe(5);
  expect(startPage(15, 10)).toBe(9);
  expect(startPage(5, 10, true)).toBe(0);
  expect(startPage(null, 0)).toBe(0);
});

test('grid columns grow with the screen', () => {
  expect([390, 600, 900, 1200, 1600].map(gridColumns)).toEqual([3, 4, 5, 6, 8]);
});

test('only the chapter being read and its neighbours hold pictures', () => {
  expect(holdsPictures(4, 4)).toBe(true);
  expect(holdsPictures(3, 4)).toBe(true);
  expect(holdsPictures(5, 4)).toBe(true);
  expect(holdsPictures(2, 4)).toBe(false);
  expect(holdsPictures(0, 30)).toBe(false);
});

test('phones and tablets keep fewer screens of pages drawn than the web', () => {
  expect(readerWindow('ios')).toBe(3);
  expect(readerWindow('android')).toBe(3);
  expect(readerWindow('web')).toBe(7);
});

test('the strip starts again from the chapter before once in its third chapter', () => {
  expect(chaptersToDrop(0)).toBe(0);
  expect(chaptersToDrop(1)).toBe(0);
  expect(chaptersToDrop(2)).toBe(1);
  expect(chaptersToDrop(5)).toBe(4);
});

test('the place stays the same when chapters leave the top of the strip', () => {
  const page = (n: number) => ({ url: `/p/${n}`, width: 800, height: 3000 }) as never;
  const items = stripItems([
    { id: 1, pages: [page(0), page(1)] },
    { id: 2, pages: [page(0)] },
    { id: 3, pages: [page(0), page(1), page(2)] },
  ]);
  // chapter 3, page 1 is item 6 (1:0 1:1 1:end 2:0 2:end 3:0 3:1)
  expect(items[6].key).toBe('3:1');
  const after = placeAfterDrop(items, 2, { index: 6, offset: 0.4 });
  const kept = stripItems([{ id: 3, pages: [page(0), page(1), page(2)] }]);
  expect(kept[after.index].key).toBe('3:1');
  expect(after.offset).toBe(0.4);
});

test('sliced tall pages expand into image tiles + virtual gutters with zero intra-page gap and exact (page, offset) round-trip', () => {
  const tallPage = {
    index: 0,
    width: 800,
    height: 4500,
    url: '/p/0',
    slices: [
      { kind: 'img' as const, y: 0, h: 1500, slice: 0, url: '/p/0?slice=0', thumbhash: 'AAA' },
      { kind: 'gutter' as const, y: 1500, h: 500, color: '#000000' },
      { kind: 'img' as const, y: 2000, h: 2500, slice: 1, url: '/p/0?slice=1', thumbhash: 'BBB' },
    ],
  };
  const items = stripItems([{ id: 10, pages: [tallPage] }]);
  expect(items.map((x) => x.kind)).toEqual(['page', 'gutter', 'page', 'end']);
  // Gap is suppressed between slices of the same source page, applied only after the last slice
  expect(itemGap(items[0], 12)).toBe(0);
  expect(itemGap(items[1], 12)).toBe(0);
  expect(itemGap(items[2], 12)).toBe(12);
  // Heights scale proportionally from source pixels
  expect(stripItemHeight(items[0], 400)).toBe(750);
  expect(stripItemHeight(items[1], 400)).toBe(250);
  expect(stripItemHeight(items[2], 400)).toBe(1250);

  // Halfway through slice 1 (y=2000 + 0.5 * 2500 = 3250 / 4500 = 0.7222...)
  const saved = toPageProgress(items[2], 0.5, 1);
  expect(saved.page).toBe(0);
  expect(saved.offset).toBeCloseTo(3250 / 4500, 5);

  // Restoring that exact source (page, offset) lands back on slice 1 at 0.5
  const restored = fromPageProgress(items, 0, saved.page, saved.offset);
  expect(restored.index).toBe(2);
  expect(restored.offset).toBeCloseTo(0.5, 5);

  // Paged mode keeps 1 logical item per source page (`expandSlices: false`)
  const paged = stripItems([{ id: 10, pages: [tallPage] }], { expandSlices: false });
  expect(paged.map((x) => x.kind)).toEqual(['page', 'end']);
});

test('pagedSlices matches tall un-expanded sliced pages and ignores short or vertical-expanded items', () => {
  const slices = [
    { kind: 'img' as const, y: 0, h: 1500, slice: 0, url: '/p/0?slice=0' },
    { kind: 'gutter' as const, y: 1500, h: 500, color: '#ffffff' },
    { kind: 'img' as const, y: 2000, h: 2500, slice: 1, url: '/p/0?slice=1' },
  ];
  const tallPage = { index: 0, width: 800, height: 4500, url: '/p/0', slices };
  const shortSlicedPage = { index: 1, width: 1600, height: 2400, url: '/p/1', slices };
  const borderlinePage = { index: 2, width: 720, height: 1800, url: '/p/2', slices };

  // Paged mode (expandSlices: false)
  const paged = stripItems([{ id: 10, pages: [tallPage, shortSlicedPage, borderlinePage] }], { expandSlices: false });
  const tallItem = paged[0] as Extract<(typeof paged)[number], { kind: 'page' }>;
  const shortItem = paged[1] as Extract<(typeof paged)[number], { kind: 'page' }>;
  const borderItem = paged[2] as Extract<(typeof paged)[number], { kind: 'page' }>;

  expect(pagedSlices(tallItem, 400, 800)).toBe(slices);
  expect(pagedSlices(shortItem, 400, 800)).toBeNull(); // ratio 1.5 < 2.5 -> single image in PagedReader
  expect(pagedSlices(borderItem, 412, 915)).toBeNull(); // fits phone screen without scrolling
  expect(pagedSlices(borderItem, 800, 800)).toBe(slices); // tall on laptop viewport

  // Vertical mode (expandSlices: true) already expanded slices into individual items
  const vertical = stripItems([{ id: 10, pages: [tallPage] }], { expandSlices: true });
  const vertSlice = vertical[0] as Extract<(typeof vertical)[number], { kind: 'page' }>;
  expect(pagedSlices(vertSlice, 400, 800)).toBeNull();
});

test('resolveReadingItem tracks slice index forward and backward without getting stuck at a high-water mark', () => {
  const sliced = (index: number) => ({
    index,
    width: 800,
    height: 4500,
    url: `/p/${index}`,
    slices: [
      { kind: 'img' as const, y: 0, h: 1500, slice: 0, url: `/p/${index}?slice=0` },
      { kind: 'img' as const, y: 1500, h: 1500, slice: 1, url: `/p/${index}?slice=1` },
      { kind: 'img' as const, y: 3000, h: 1500, slice: 2, url: `/p/${index}?slice=2` },
    ],
  });
  const items = stripItems([
    { id: 1, pages: [sliced(0), sliced(1), sliced(2)] },
    { id: 2, pages: [{ index: 0, width: 800, height: 1200, url: '/c2/p/0' }] },
  ]);
  // seg 0: page 0 -> 0,1,2 | page 1 -> 3,4,5 | page 2 -> 6,7,8 | end -> 9
  // seg 1: page 0 -> 10 | end -> 11

  // Initial / null reading falls back to first slice of logical page
  expect(resolveReadingItem(items, { seg: 0, page: 1 }, null)).toBe(3);

  // Within the same page: tracks forward (3 -> 5) and backward (5 -> 4)
  expect(resolveReadingItem(items, { seg: 0, page: 1 }, { items, index: 5 })).toBe(5);
  expect(resolveReadingItem(items, { seg: 0, page: 1 }, { items, index: 4 })).toBe(4);

  // Backward scrub/scroll to an earlier page before onReading updates: does NOT stay stuck at index 7
  expect(resolveReadingItem(items, { seg: 0, page: 0 }, { items, index: 7 })).toBe(0);
  expect(resolveReadingItem(items, { seg: 0, page: 1 }, { items, index: 10 })).toBe(3);

  // On the chapter end card (logical page is last page = 2): stays at index 9
  expect(resolveReadingItem(items, { seg: 0, page: 2 }, { items, index: 9 })).toBe(9);
  // Scrubbing back from end card to page 0 resets to 0
  expect(resolveReadingItem(items, { seg: 0, page: 0 }, { items, index: 9 })).toBe(0);

  // Stale items reference falls back to itemOf
  expect(resolveReadingItem(items, { seg: 0, page: 1 }, { items: [], index: 5 })).toBe(3);
});
