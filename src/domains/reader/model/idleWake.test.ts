import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_IDLE_WAKE_MS, IdleWakeController } from './idleWake';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('IdleWakeController', () => {
  it('activates on touch, releases after idle timeout, and re-activates on next gesture', () => {
    const on = vi.fn();
    const off = vi.fn();
    const wake = new IdleWakeController(on, off, DEFAULT_IDLE_WAKE_MS);

    wake.touch();
    expect(on).toHaveBeenCalledTimes(1);
    expect(wake.isActive()).toBe(true);

    // Interaction halfway resets the idle window
    vi.advanceTimersByTime(DEFAULT_IDLE_WAKE_MS - 1_000);
    wake.touch();
    expect(on).toHaveBeenCalledTimes(1);
    expect(off).not.toHaveBeenCalled();

    // No interaction for full timeout releases wake lock
    vi.advanceTimersByTime(DEFAULT_IDLE_WAKE_MS);
    expect(off).toHaveBeenCalledTimes(1);
    expect(wake.isActive()).toBe(false);

    // Next scroll re-activates
    wake.touch();
    expect(on).toHaveBeenCalledTimes(2);
    expect(wake.isActive()).toBe(true);

    wake.dispose();
    expect(off).toHaveBeenCalledTimes(2);
    // Touches after dispose are ignored
    wake.touch();
    expect(on).toHaveBeenCalledTimes(2);
  });
});
