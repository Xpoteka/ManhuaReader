import { describe, expect, it } from 'vitest';

import { SECRET_TAPS, tap } from './taps';

/** Taps at these times (ms), from nothing: whether the last one unlocked. */
function run(times: number[]) {
  let taps: number[] = [];
  const unlocks: boolean[] = [];
  for (const at of times) {
    const next = tap(taps, at);
    taps = next.taps;
    unlocks.push(next.unlocked);
  }
  return unlocks;
}

describe('tap', () => {
  it('seven quick taps unlock, on the seventh', () => {
    expect(SECRET_TAPS).toBe(7);
    expect(run([0, 300, 600, 900, 1200, 1500, 1800])).toEqual([false, false, false, false, false, false, true]);
  });

  it('a pause longer than a second starts the count again', () => {
    const unlocks = run([0, 300, 600, 2000, 2300, 2600, 2900, 3200, 3500]);
    expect(unlocks.indexOf(true)).toBe(-1);
    expect(run([0, 300, 600, 2000, 2300, 2600, 2900, 3200, 3500, 3800])).toContain(true);
  });

  it('after unlocking, the next seven taps are needed again', () => {
    const times = Array.from({ length: 14 }, (_, i) => i * 200);
    expect(run(times).filter(Boolean)).toHaveLength(2);
  });

  it('a clock that went back starts again', () => {
    expect(tap([5000], 1000)).toEqual({ taps: [1000], unlocked: false });
  });
});
