/**
 * Pull to refresh on the web (phones and tablets): react-native-web has no RefreshControl, it only wraps the
 * list in a View. This one listens for a finger pulling down while the list is at its top, shows a round
 * balloon with the refresh icon turning as it is pulled, and loads again when let go far enough. While it
 * loads, the balloon holds the Loader. The mouse and trackpad never trigger it.
 */
import { type ComponentRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { type RefreshControlProps, type StyleProp, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { lift, useColors } from '@/lib/theme';

import { Icon } from './ui/icon';
import { Loader } from './ui/loader';

/** How far to pull (after damping) before letting go loads again. */
export const PULL_THRESHOLD = 64;
const MAX = 96;
const SIZE = 40;

type Props = RefreshControlProps & { children?: ReactNode; style?: StyleProp<ViewStyle> };

export function Refresh({ refreshing, onRefresh, children, style, enabled = true }: Props) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [pull, setPull] = useState(0);
  const latest = useRef({ onRefresh, refreshing, enabled });
  useEffect(() => {
    latest.current = { onRefresh, refreshing, enabled };
  });

  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const st = { y: 0, x: 0, on: false, dist: 0 };
    // the list's own scrolling element is the first child; the balloon comes after it
    const scroller = () => node.firstElementChild as HTMLElement | null;
    const atTop = () => (scroller()?.scrollTop ?? 0) <= 0;
    const start = (e: TouchEvent) => {
      st.on = e.touches.length === 1 && latest.current.enabled !== false && !latest.current.refreshing && atTop();
      st.dist = 0;
      if (st.on) {
        st.y = e.touches[0].clientY;
        st.x = e.touches[0].clientX;
      }
    };
    const move = (e: TouchEvent) => {
      if (!st.on) return;
      const dy = e.touches[0].clientY - st.y;
      const dx = Math.abs(e.touches[0].clientX - st.x);
      if (dy <= 0 || !atTop() || (st.dist === 0 && dx > dy)) {
        // scrolling, or swiping sideways (a row of covers): not a pull
        if (st.dist) setPull(0);
        st.dist = 0;
        if (dy < 0 || dx > dy) st.on = false;
        return;
      }
      if (e.cancelable) e.preventDefault(); // no rubber band or browser reload while pulling
      st.dist = Math.min(MAX, dy * 0.5);
      setPull(st.dist);
    };
    const end = () => {
      if (!st.on) return;
      st.on = false;
      const go = st.dist >= PULL_THRESHOLD;
      st.dist = 0;
      setPull(0);
      if (go) latest.current.onRefresh?.();
    };
    node.addEventListener('touchstart', start, { passive: true });
    node.addEventListener('touchmove', move, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    return () => {
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', end);
    };
  }, []);

  const shown = refreshing || pull > 0;
  const y = refreshing ? 12 : Math.min(pull, PULL_THRESHOLD) - SIZE / 2;
  const ready = pull >= PULL_THRESHOLD;
  return (
    <View ref={ref} style={[{ flex: 1 }, style]} testID="pull-to-refresh">
      {children}
      {shown ? (
        <View
          pointerEvents="none"
          testID={refreshing ? 'refreshing' : 'pulling'}
          className="absolute items-center justify-center self-center rounded-full border-rule border-foreground bg-popover"
          style={[
            { top: insets.top, width: SIZE, height: SIZE, transform: [{ translateY: y }], opacity: refreshing ? 1 : Math.min(1, pull / PULL_THRESHOLD + 0.2) },
            ready || refreshing ? lift(c) : null,
          ]}>
          {refreshing ? (
            <Loader label="Loading again" />
          ) : (
            <View style={{ transform: [{ rotate: `${Math.round((pull / PULL_THRESHOLD) * 270)}deg` }] }}>
              <Icon name="refresh" size={18} />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}
