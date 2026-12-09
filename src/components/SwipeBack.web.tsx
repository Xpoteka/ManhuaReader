/**
 * Swipe right to go back a page inside a sheet, in a phone's browser (1.20.0). Plain touch events on the page:
 * a finger that starts out moving right takes the page, anything else is left to the browser (the list
 * scrolls) and to the sheet (swipe down). The page says `touch-action: pan-y`, so the browser never claims
 * a sideways finger for itself.
 */
import { useEffect, useRef } from 'react';
import type { ViewStyle } from 'react-native';
import Animated, { useReducedMotion, withSpring, withTiming } from 'react-native-reanimated';

import type { SwipeBackProps } from './SwipeBack';
import { closeDuration, LET_GO, SETTLE, shouldGoBack } from './sheetMotion';

export function SwipeBack({ x, width, onPeek, onBack, style, testID, children }: SwipeBackProps) {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const calls = useRef({ onPeek, onBack, still });
  useEffect(() => {
    calls.current = { onPeek, onBack, still };
  }, [onPeek, onBack, still]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // one touch: where it started, whether it is ours (undecided, moves the page, someone else's), the last moves
    let id: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let base = 0;
    let mode: 'wait' | 'back' | 'other' = 'wait';
    let samples: { x: number; t: number }[] = [];

    const start = (e: TouchEvent) => {
      if (id !== null || e.touches.length !== 1) return;
      const t = e.touches[0];
      id = t.identifier;
      x0 = t.clientX;
      y0 = t.clientY;
      mode = 'wait';
      samples = [{ x: t.clientX, t: e.timeStamp }];
    };
    const move = (e: TouchEvent) => {
      const t = Array.from(e.changedTouches).find((c) => c.identifier === id);
      if (!t) return;
      samples.push({ x: t.clientX, t: e.timeStamp });
      if (samples.length > 5) samples.shift();
      if (mode === 'wait') {
        const dx = t.clientX - x0;
        const dy = t.clientY - y0;
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dx > 0 && dx > Math.abs(dy) * 1.2) {
          mode = 'back';
          base = t.clientX;
          calls.current.onPeek(true);
        } else mode = 'other';
      }
      if (mode !== 'back') return;
      if (e.cancelable) e.preventDefault();
      x.set(Math.max(0, t.clientX - base));
    };
    const end = (e: TouchEvent) => {
      if (!Array.from(e.changedTouches).some((c) => c.identifier === id)) return;
      id = null;
      if (mode !== 'back') return;
      mode = 'wait';
      const first = samples[0];
      const last = samples[samples.length - 1];
      const v = e.type === 'touchend' && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
      const w = width.get();
      if (e.type === 'touchend' && shouldGoBack(x.get(), v, w)) {
        const timing = calls.current.still ? { duration: 0 } : { ...LET_GO, duration: closeDuration(w - x.get(), v) };
        x.set(withTiming(w, timing, (done) => (done ? calls.current.onBack() : undefined)));
      } else {
        x.set(withSpring(0, SETTLE, (done) => (done ? calls.current.onPeek(false) : undefined)));
      }
      // a finger that moved the page doesn't also press the chip it started on
      const swallow = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      el.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 400);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [x, width]);

  return (
    <Animated.View ref={ref as never} testID={testID} style={[{ touchAction: 'pan-y' } as ViewStyle, style]}>
      {children}
    </Animated.View>
  );
}
