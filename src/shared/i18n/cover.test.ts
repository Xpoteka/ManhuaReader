import { expect, test } from 'vitest';

import { coverWhenCovered, coverWhenDrawn } from './cover';

test('screens drawn while the cover still comes in do not take it away (the switch would never happen)', () => {
  expect(coverWhenDrawn('in')).toBe('in');
  expect(coverWhenDrawn('off')).toBe('off');
  expect(coverWhenDrawn('out')).toBe('out');
});

test('the cover goes once the screens are drawn in the new language', () => {
  expect(coverWhenCovered(true)).toBe('drawing');
  expect(coverWhenDrawn(coverWhenCovered(true))).toBe('out');
  expect(coverWhenCovered(false)).toBe('out');
});
