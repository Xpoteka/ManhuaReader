/** Tells a double tap from a single one, which then waits a moment (1.49.0; only where a double tap zooms). */
import { useCallback, useEffect, useRef } from 'react';

/** A second tap within this, near the first, makes a double tap (ms). */
export const DOUBLE_TAP_MS = 240;
const NEAR = 48;

export type Tap = { x: number; y: number };

/** `tap(at, now)`: with `now` the single tap doesn't wait, and doesn't start a double one. */
export function useDoubleTap(onSingle: (at: Tap) => void, onDouble: (at: Tap) => void) {
  const first = useRef<(Tap & { timer: ReturnType<typeof setTimeout> }) | null>(null);
  useEffect(
    () => () => {
      if (first.current) clearTimeout(first.current.timer);
    },
    [],
  );
  return useCallback(
    (at: Tap, now = false) => {
      const before = first.current;
      if (before) {
        clearTimeout(before.timer);
        first.current = null;
        if (!now && Math.hypot(at.x - before.x, at.y - before.y) < NEAR) {
          onDouble(at);
          return;
        }
      }
      if (now) {
        onSingle(at);
        return;
      }
      const timer = setTimeout(() => {
        first.current = null;
        onSingle(at);
      }, DOUBLE_TAP_MS);
      first.current = { ...at, timer };
    },
    [onSingle, onDouble],
  );
}
