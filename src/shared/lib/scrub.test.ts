import { expect, test } from 'vitest';

import { labelLeft, partOf, placeAt } from './scrub';

test('the finger picks a page, from the right for manga', () => {
  expect(placeAt(0, 200, 21)).toBe(0);
  expect(placeAt(100, 200, 21)).toBe(10);
  expect(placeAt(200, 200, 21)).toBe(20);
  expect(placeAt(0, 200, 21, true)).toBe(20);
  expect(placeAt(190, 200, 21, true)).toBe(1);
  expect(placeAt(-40, 200, 21)).toBe(0); // the finger may leave the bar
  expect(placeAt(900, 200, 21)).toBe(20);
  expect(placeAt(50, 0, 21)).toBe(0); // not laid out yet
  expect(placeAt(50, 200, 1)).toBe(0);
});

test('the bar is empty on the first page and full on the last', () => {
  expect(partOf(0, 21)).toBe(0);
  expect(partOf(20, 21)).toBe(1);
  expect(partOf(0, 1)).toBe(1);
});

test('the label stays on the bar', () => {
  expect(labelLeft(100, 200, 60)).toBe(70);
  expect(labelLeft(5, 200, 60)).toBe(0);
  expect(labelLeft(199, 200, 60)).toBe(140);
});
