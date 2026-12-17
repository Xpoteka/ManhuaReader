import { describe, expect, it } from 'vitest';

import { navMode, WIDE_SCREEN } from './screen';

describe('navMode', () => {
  it('gives the apps the floating tab bar at any width (phones and tablets)', () => {
    for (const os of ['ios', 'android'] as const) {
      expect(navMode(os, 390)).toBe('bar');
      expect(navMode(os, WIDE_SCREEN)).toBe('bar');
      expect(navMode(os, 1366)).toBe('bar');
    }
  });

  it('gives the website the sidebar when wide, and a burger menu when narrower', () => {
    expect(navMode('web', 1280)).toBe('sidebar');
    expect(navMode('web', WIDE_SCREEN)).toBe('sidebar');
    expect(navMode('web', WIDE_SCREEN - 1)).toBe('burger');
    expect(navMode('web', 412)).toBe('burger');
  });
});
