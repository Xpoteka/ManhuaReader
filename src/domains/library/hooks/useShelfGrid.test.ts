// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useShelfGrid } from './useShelfGrid';

const screen = vi.hoisted(() => ({ width: 390 }));
vi.mock('react-native', async (actual) => ({ ...(await actual<object>()), useWindowDimensions: () => ({ width: screen.width, height: 800 }) }));

describe('useShelfGrid', () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
  });

  it('fits at least three covers of 104 or more on a phone', () => {
    screen.width = 390;
    const { result } = renderHook(() => useShelfGrid());
    expect(result.current).toMatchObject({ cols: 3, wide: false, padding: 16 });
    expect(result.current.tile).toBeGreaterThanOrEqual(104);
  });

  it('leaves room for the sidebar on the wide website, and follows the measured width', () => {
    Platform.OS = 'web';
    screen.width = 1280;
    const { result } = renderHook(() => useShelfGrid());
    expect(result.current.wide).toBe(true);
    expect(result.current.cols).toBe(7); // (1280 - 248 - 64 + 12) / 140
    act(() => result.current.onLayout(600));
    expect(result.current.cols).toBe(4);
  });

  it('gives a tablet the whole width: the apps have the floating tab bar, not a sidebar (1.33.0)', () => {
    screen.width = 1280;
    const { result } = renderHook(() => useShelfGrid());
    expect(result.current.wide).toBe(true);
    expect(result.current.cols).toBe(8); // (1280 - 64 + 12) / 140
  });
});
