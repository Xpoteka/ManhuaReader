import { describe, expect, it } from 'vitest';

import { isSliceRatioMismatch, retryDelay, SLICE_RATIO_LIMIT } from './pictureRetry';

describe('retryDelay', () => {
  it('returns 1s, 3s, 8s then null', () => {
    expect(retryDelay(1)).toBe(1_000);
    expect(retryDelay(2)).toBe(3_000);
    expect(retryDelay(3)).toBe(8_000);
    expect(retryDelay(4)).toBeNull();
  });
});

describe('isSliceRatioMismatch', () => {
  it('allows matching and moderately close slice aspect ratios', () => {
    expect(SLICE_RATIO_LIMIT).toBe(2.5);
    expect(isSliceRatioMismatch(390, 780, 800, 1600)).toBe(false);
    expect(isSliceRatioMismatch(390, 780, 800, 3900)).toBe(false); // 2.4375x <= 2.5x
    expect(isSliceRatioMismatch(390, 780, 800, 650)).toBe(false); // expected/actual = 2.46x <= 2.5x
  });

  it('rejects a whole tall page loaded into a slice box', () => {
    expect(isSliceRatioMismatch(390, 780, 800, 15_000)).toBe(true); // 9.375x
    expect(isSliceRatioMismatch(390, 1500, 800, 15_000)).toBe(true); // 4.875x
  });

  it('rejects an unexpectedly wide/short image loaded into a tall slice box', () => {
    expect(isSliceRatioMismatch(390, 1000, 1600, 400)).toBe(true); // expected/actual = 10.25x
  });

  it('ignores missing or non-positive dimensions', () => {
    expect(isSliceRatioMismatch(undefined, 780, 800, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, undefined, 800, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, 780, 0, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, 780, 800, 0)).toBe(false);
    expect(isSliceRatioMismatch(-10, 780, 800, 15_000)).toBe(false);
  });
});
