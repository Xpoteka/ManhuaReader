/**
 * Pull to refresh in the browser (phones and tablets): react-native-web has no RefreshControl. This wraps a
 * list, listens for a finger pulling down while the list is at its top, and loads again when the finger lets
 * go far enough. RefreshMark draws it. The mouse and trackpad never trigger it.
 */
import { type ComponentRef, type ReactElement, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { markTop, webMove, webPull } from './pull';

import { RefreshMark, type RefreshMarkHandle } from './RefreshMark';

type Props = {
  refreshing: boolean;
  onRefresh: () => void;
  /** Pulled too far, the ink spirit dangles down (1.31.0, Home's easter egg; not on Android, whose own spinner can't be pulled further). */
  peek?: boolean;
  /** The list: a ScrollView or a FlatList. */
  children: ReactElement;
};

export function PullToRefresh({ refreshing, onRefresh, peek, children }: Props) {
  const insets = useSafeAreaInsets();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const mark = useRef<RefreshMarkHandle>(null);
  const [top, setTop] = useState(0);
  const latest = useRef({ onRefresh, refreshing, safeTop: insets.top });
  useEffect(() => {
    latest.current = { onRefresh, refreshing, safeTop: insets.top };
  });

  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;
    const st = { y: 0, x: 0, on: false, pulling: false };
    // the list's own scrolling element is the first child; the sign comes after it
    const atTop = () => ((node.firstElementChild as HTMLElement | null)?.scrollTop ?? 0) <= 0;
    const start = (e: TouchEvent) => {
      st.on = e.touches.length === 1 && !latest.current.refreshing && atTop();
      st.pulling = false;
      if (!st.on) return;
      st.y = e.touches[0].clientY;
      st.x = e.touches[0].clientX;
      setTop(markTop(latest.current.safeTop, node.getBoundingClientRect().top));
    };
    const move = (e: TouchEvent) => {
      if (!st.on) return;
      const dy = e.touches[0].clientY - st.y;
      const what = atTop() ? webMove(e.touches[0].clientX - st.x, dy, st.pulling) : 'stop';
      if (what !== 'pull') {
        // scrolling, or swiping sideways along a row of covers: not a pull
        if (st.pulling) mark.current?.pull(0);
        st.pulling = false;
        if (what === 'stop') st.on = false;
        return;
      }
      if (e.cancelable) e.preventDefault(); // no rubber band or browser reload while pulling
      st.pulling = true;
      mark.current?.pull(webPull(dy));
    };
    const end = () => {
      if (!st.on) return;
      st.on = false;
      if (!st.pulling) return;
      st.pulling = false;
      if (mark.current?.release()) latest.current.onRefresh();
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

  return (
    <View ref={ref} style={{ flex: 1 }} testID="pull-to-refresh">
      {children}
      <RefreshMark ref={mark} refreshing={refreshing} top={top} peek={peek} />
    </View>
  );
}
