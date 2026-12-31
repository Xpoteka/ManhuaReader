// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DOUBLE_TAP_MS, useDoubleTap } from './useDoubleTap';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const single = vi.fn();
  const double = vi.fn();
  return { single, double, tap: renderHook(() => useDoubleTap(single, double)).result.current };
};

it('a single tap counts after a moment, two near each other are a double one', () => {
  const { single, double, tap } = setup();
  tap({ x: 10, y: 10 });
  expect(single).not.toHaveBeenCalled();
  vi.advanceTimersByTime(DOUBLE_TAP_MS);
  expect(single).toHaveBeenCalledTimes(1);
  tap({ x: 10, y: 10 });
  tap({ x: 20, y: 12 });
  vi.advanceTimersByTime(DOUBLE_TAP_MS);
  expect(double).toHaveBeenCalledWith({ x: 20, y: 12 });
  expect(single).toHaveBeenCalledTimes(1);
});

it('taps at the edges turn pages at once, however quick', () => {
  const { single, double, tap } = setup();
  tap({ x: 390, y: 400 }, true);
  tap({ x: 390, y: 400 }, true);
  expect(single).toHaveBeenCalledTimes(2);
  expect(double).not.toHaveBeenCalled();
});

it('an immediate tap right after a delayed tap never triggers a double tap', () => {
  const { single, double, tap } = setup();
  tap({ x: 200, y: 400 }, false);
  tap({ x: 204, y: 404 }, true);
  vi.advanceTimersByTime(DOUBLE_TAP_MS);
  expect(double).not.toHaveBeenCalled();
  expect(single).toHaveBeenCalledTimes(1);
});
