import { describe, expect, it, vi } from 'vitest';

import { shown, tapped, timings } from './timing';

describe('timing marks', () => {
  it('measures from the last tap, once for each thing shown', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    tapped(1_000);
    shown('page', 1_120);
    shown('page', 1_500);
    shown('series', 1_300);
    tapped(2_000);
    shown('page', 2_080);
    expect(timings().map(({ what, ms }) => [what, ms])).toEqual([
      ['page', 120],
      ['series', 300],
      ['page', 80],
    ]);
  });
});
