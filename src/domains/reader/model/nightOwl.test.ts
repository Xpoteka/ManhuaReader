import { describe, expect, it } from 'vitest';

import { isNightOwl } from './nightOwl';

const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m);

describe('isNightOwl', () => {
  it('from 3:00 to 3:59 in the morning, on the device’s own clock', () => {
    expect(isNightOwl(at(3))).toBe(true);
    expect(isNightOwl(at(3, 59))).toBe(true);
  });

  it('not a minute before or after, nor in the afternoon', () => {
    expect(isNightOwl(at(2, 59))).toBe(false);
    expect(isNightOwl(at(4))).toBe(false);
    expect(isNightOwl(at(15, 30))).toBe(false);
  });
});
