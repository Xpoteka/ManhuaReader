import { fitContain, gridColumns, offsets, pageAt, pageHeight, startPage, tapZone } from '../layout';

test('page heights follow the image ratio, with a fallback', () => {
  expect(pageHeight({ width: 800, height: 2000 }, 400)).toBe(1000);
  expect(pageHeight({ width: null, height: null }, 400)).toBe(580);
});

test('offsets and the page on screen', () => {
  const tops = offsets([1000, 500, 800], 10);
  expect(tops).toEqual([0, 1010, 1520, 2320]);
  expect(pageAt(tops, 0, 600)).toBe(0);
  expect(pageAt(tops, 900, 600)).toBe(1); // a third of the screen into page 2
  expect(pageAt(tops, 1300, 600)).toBe(1); // page 3 is not a third of the way down yet
  expect(pageAt(tops, 1400, 600)).toBe(2);
  expect(pageAt(tops, 1720, 600)).toBe(2); // the bottom: the last page
  expect(pageAt([0], 0, 600)).toBe(0);
});

test('short last page counts once the bottom is reached', () => {
  const tops = offsets([1000, 1000, 100], 0);
  expect(pageAt(tops, 1500, 600)).toBe(2);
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
