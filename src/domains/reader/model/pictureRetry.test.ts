import { describe, expect, it } from 'vitest';

import { isSliceRatioMismatch, retryDelay, SLICE_MIN_BOX, SLICE_RATIO_LIMIT, STALL_MS } from './pictureRetry';

describe('retryDelay', () => {
  it('returns 1s, 3s, 8s then null', () => {
    expect(retryDelay(1)).toBe(1_000);
    expect(retryDelay(2)).toBe(3_000);
    expect(retryDelay(3)).toBe(8_000);
    expect(retryDelay(4)).toBeNull();
  });

  it('gives stall detection headroom above the 12 s live server crop wait', () => {
    expect(STALL_MS).toBe(18_000);
  });
});

describe('isSliceRatioMismatch', () => {
  it('allows matching and slightly rounded slice aspect ratios within SLICE_RATIO_LIMIT', () => {
    expect(SLICE_RATIO_LIMIT).toBe(1.2);
    expect(SLICE_MIN_BOX).toBe(40);
    expect(isSliceRatioMismatch(390, 780, 800, 1600)).toBe(false); // 1.0x
    expect(isSliceRatioMismatch(390, 780, 800, 1680)).toBe(false); // 1.05x
    expect(isSliceRatioMismatch(390, 780, 800, 1840)).toBe(false); // 1.15x
    expect(isSliceRatioMismatch(390, 780, 800, 1400)).toBe(false); // expected/actual = 1.143x
  });

  it('rejects 2-slice and multi-slice whole pages loaded into a slice box', () => {
    // Whole 800x2600 page into a 1500 px slice box (~1.73x)
    expect(isSliceRatioMismatch(800, 1500, 800, 2600)).toBe(true);
    expect(isSliceRatioMismatch(390, 731, 800, 2600)).toBe(true);
    // Whole 800x2201 page into a 1500 px slice box (~1.47x)
    expect(isSliceRatioMismatch(800, 1500, 800, 2201)).toBe(true);
    expect(isSliceRatioMismatch(390, 731, 800, 2201)).toBe(true);
    // Just above the 1.2x threshold (~1.22x)
    expect(isSliceRatioMismatch(390, 780, 800, 1950)).toBe(true);
    // Large multi-slice whole page
    expect(isSliceRatioMismatch(390, 780, 800, 15_000)).toBe(true); // 9.375x
    expect(isSliceRatioMismatch(390, 1500, 800, 15_000)).toBe(true); // 4.875x
  });

  it('rejects an unexpectedly wide/short image loaded into a tall slice box', () => {
    expect(isSliceRatioMismatch(390, 1000, 1600, 400)).toBe(true); // expected/actual = 10.25x
    expect(isSliceRatioMismatch(390, 780, 800, 1300)).toBe(true); // expected/actual = 1.23x
  });

  it('exempts very small slice boxes (< 40 px on either side) from rounding false positives', () => {
    expect(isSliceRatioMismatch(390, 20, 800, 1600)).toBe(false);
    expect(isSliceRatioMismatch(390, 39, 800, 1600)).toBe(false);
    expect(isSliceRatioMismatch(39, 200, 800, 100)).toBe(false);
    // At >= 40 px on both sides, mismatches are still caught
    expect(isSliceRatioMismatch(40, 40, 800, 1600)).toBe(true);
  });

  it('ignores missing or non-positive dimensions', () => {
    expect(isSliceRatioMismatch(undefined, 780, 800, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, undefined, 800, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, 780, 0, 15_000)).toBe(false);
    expect(isSliceRatioMismatch(390, 780, 800, 0)).toBe(false);
    expect(isSliceRatioMismatch(-10, 780, 800, 15_000)).toBe(false);
  });
});
