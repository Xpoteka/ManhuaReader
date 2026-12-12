import { describe, expect, test } from 'vitest';

import { closeDuration, shouldDismiss, shouldGoBack } from '@/lib/sheet';

describe('swipe down on a sheet (1.11.0)', () => {
  test('a third of the way down closes, less springs back', () => {
    expect(shouldDismiss(150, 0, 600)).toBe(false);
    expect(shouldDismiss(201, 0, 600)).toBe(true);
    // a tall sheet doesn't need a third: 220 points is enough
    expect(shouldDismiss(230, 0, 900)).toBe(true);
  });
  test('a flick closes from a short way down, a tremble does not', () => {
    expect(shouldDismiss(40, 0.8, 600)).toBe(true);
    expect(shouldDismiss(8, 2, 600)).toBe(false);
    expect(shouldDismiss(40, 0.3, 600)).toBe(false);
  });
  test('the rest of the way down follows the finger, within limits', () => {
    expect(closeDuration(300, 0)).toBe(200);
    expect(closeDuration(300, 2)).toBe(150);
    expect(closeDuration(10, 3)).toBe(90);
    expect(closeDuration(900, 1)).toBe(220);
  });
});

describe('swipe right to go back a page in a sheet (1.20.0)', () => {
  test('a third of the way across goes back, less springs back', () => {
    expect(shouldGoBack(100, 0, 390)).toBe(false);
    expect(shouldGoBack(140, 0, 390)).toBe(true);
  });
  test('a flick goes back from a short way, a tremble or a flick left does not', () => {
    expect(shouldGoBack(40, 0.8, 390)).toBe(true);
    expect(shouldGoBack(10, 2, 390)).toBe(false);
    expect(shouldGoBack(40, 0.2, 390)).toBe(false);
    expect(shouldGoBack(40, -1, 390)).toBe(false);
  });
});
