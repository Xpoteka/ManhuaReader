/**
 * Swipe down to close a bottom sheet in a phone's browser. Plain touch events on the sheet: the browser
 * keeps scrolling the sheet's lists natively, and a finger moving down where nothing scrolls up any more
 * (the handle, the title, a list at its top) takes the sheet instead. Moves the page behind would make
 * (iOS rubber-banding the whole page, Android pull to refresh) are stopped, so the list keeps the finger.
 */
import { type ReactNode, useEffect, useRef } from 'react';
import { type LayoutChangeEvent, ScrollView, type ScrollViewProps, type ViewStyle } from 'react-native';
import Animated, { type SharedValue, withSpring } from 'react-native-reanimated';

import type { SheetStyle } from './SheetDrag';
import { SETTLE, shouldDismiss } from './sheetMotion';

/** The nearest element between `el` and the sheet that scrolls up and down. */
function scrollerOf(el: Element | null, sheet: HTMLElement): HTMLElement | null {
  for (let e = el; e && e !== sheet; e = e.parentElement) {
    if (!(e instanceof HTMLElement) || e.scrollHeight <= e.clientHeight + 1) continue;
    const o = getComputedStyle(e).overflowY;
    if (o === 'auto' || o === 'scroll') return e;
  }
  return null;
}

export function SheetDrag({
  y,
  height,
  onDismiss,
  onLayout,
  style,
  testID,
  children,
}: {
  y: SharedValue<number>;
  height: SharedValue<number>;
  onDismiss: (velocity: number) => void;
  onLayout: (e: LayoutChangeEvent) => void;
  style: SheetStyle;
  testID?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    dismiss.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    const sheet = ref.current;
    if (!sheet) return;
    // one touch: where it started, what it does (undecided, scrolls a list, moves the sheet, sideways), the last moves
    let id: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let base = 0;
    let lastY = 0;
    let mode: 'wait' | 'scroll' | 'drag' | 'side' = 'wait';
    let scroller: HTMLElement | null = null;
    let samples: { y: number; t: number }[] = [];

    const start = (e: TouchEvent) => {
      if (id !== null || e.touches.length !== 1) return;
      const t = e.touches[0];
      id = t.identifier;
      x0 = t.clientX;
      y0 = lastY = t.clientY;
      mode = 'wait';
      scroller = scrollerOf(e.target as Element, sheet);
      samples = [{ y: t.clientY, t: e.timeStamp }];
    };
    const move = (e: TouchEvent) => {
      const t = Array.from(e.changedTouches).find((c) => c.identifier === id);
      if (!t) return;
      const dx = t.clientX - x0;
      const dy = t.clientY - y0;
      const down = t.clientY > lastY;
      lastY = t.clientY;
      samples.push({ y: t.clientY, t: e.timeStamp });
      if (samples.length > 5) samples.shift();
      if (mode === 'wait') {
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        if (Math.abs(dx) > Math.abs(dy)) mode = 'side';
        else if (dy > 0 && (!scroller || scroller.scrollTop <= 0)) {
          mode = 'drag';
          base = t.clientY;
        } else mode = 'scroll';
      } else if (mode === 'scroll' && down && scroller && scroller.scrollTop <= 0) {
        // scrolled back to the top of the list and still pulling: from here the finger takes the sheet
        mode = 'drag';
        base = t.clientY;
      }
      if (mode === 'drag') {
        if (e.cancelable) e.preventDefault();
        y.set(Math.max(0, t.clientY - base));
      } else if (mode === 'scroll' && !scroller && e.cancelable) {
        e.preventDefault(); // nothing to scroll here: don't let the page behind move
      }
    };
    const end = (e: TouchEvent) => {
      if (!Array.from(e.changedTouches).some((c) => c.identifier === id)) return;
      id = null;
      if (mode !== 'drag') return;
      mode = 'wait';
      const first = samples[0];
      const last = samples[samples.length - 1];
      const v = e.type === 'touchend' && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      if (e.type === 'touchend' && shouldDismiss(y.get(), v, height.get())) dismiss.current(v);
      else y.set(withSpring(0, SETTLE));
      // a finger that moved the sheet doesn't also press what it started on
      if (y.get() > 6 || Math.abs(lastY - y0) > 10) {
        const swallow = (c: Event) => {
          c.stopPropagation();
          c.preventDefault();
        };
        sheet.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => sheet.removeEventListener('click', swallow, { capture: true }), 400);
      }
    };
    sheet.addEventListener('touchstart', start, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: false });
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
    return () => {
      sheet.removeEventListener('touchstart', start);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchend', end);
      sheet.removeEventListener('touchcancel', end);
    };
  }, [y, height]);

  return (
    <Animated.View ref={ref as never} testID={testID} style={style} onLayout={onLayout}>
      {children}
    </Animated.View>
  );
}

/** The part of a sheet that scrolls. Use it instead of ScrollView inside a sheet, so swipe down works from the list too. */
export function SheetScroll({ style, ...props }: ScrollViewProps) {
  // contain: reaching the end of the list never scrolls or bounces the page behind
  return <ScrollView {...props} style={[{ flexShrink: 1, overscrollBehavior: 'contain' } as ViewStyle, style]} />;
}
