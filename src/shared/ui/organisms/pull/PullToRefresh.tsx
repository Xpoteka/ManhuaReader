/**
 * Pull down from the top of a list to load it again. It wraps the list (a ScrollView or a FlatList).
 *
 * iPhone and iPad (1.21.0): the app draws its own sign, RefreshMark, the same as in the browser
 * (PullToRefresh.web.tsx). The list bounces past its top by itself; how far past it is says how far the pull
 * is, and letting go far enough loads again. Before, this was the system's spinner, which sits at the very
 * top of the list: on Home, Library and the other main pages that is behind the status bar and the camera,
 * so the page loaded again without showing anything. The series page has a bar above its list, which is
 * why it showed there.
 *
 * Android keeps its own spinner (its lists don't go past their top, so there is nothing to measure), moved
 * down from under the status bar the same way.
 */
import { cloneElement, type ComponentRef, type ComponentType, type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, Platform, RefreshControl, type ScrollViewProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { iosPull, markTop } from './pull';
import { useColors } from '@/shared/lib/theme';

import { RefreshMark, type RefreshMarkHandle } from './RefreshMark';

type Props = {
  refreshing: boolean;
  onRefresh: () => void;
  /** Pulled too far, the ink spirit dangles down (1.31.0, Home's easter egg; not on Android, whose own spinner can't be pulled further). */
  peek?: boolean;
  /** The list: a ScrollView or a FlatList. */
  children: ReactElement<ScrollViewProps>;
};
type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

export function PullToRefresh({ refreshing, onRefresh, peek, children }: Props) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const mark = useRef<RefreshMarkHandle>(null);
  const dragging = useRef(false);
  const measured = useRef(false);
  const [top, setTop] = useState(0);
  // where the list starts on the screen: under a bar of its own, or at the very top behind the status bar
  const measure = useCallback(() => {
    ref.current?.measureInWindow((_x, y) => {
      measured.current = true;
      setTop(markTop(insets.top, y));
    });
  }, [insets.top]);
  useEffect(() => {
    measured.current = false;
  }, [insets.top]);
  const list = children.props;
  // the list again, with the scroll handlers that watch for a pull (its own run too)
  const List = children.type as ComponentType<ScrollViewProps>;

  if (Platform.OS !== 'ios') {
    return (
      <View ref={ref} style={{ flex: 1 }} onLayout={measure}>
        {cloneElement(children, {
          refreshControl: (
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[c.text]} progressBackgroundColor={c.popover} progressViewOffset={top} />
          ),
        })}
      </View>
    );
  }

  const onScrollBeginDrag = (e: ScrollEvent) => {
    dragging.current = true;
    if (!measured.current) measure();
    list.onScrollBeginDrag?.(e);
  };
  const onScroll = (e: ScrollEvent) => {
    // only a finger pulls: the bounce at the end of a flick to the top is not a pull
    if (dragging.current && !refreshing) mark.current?.pull(iosPull(e.nativeEvent.contentOffset.y, e.nativeEvent.contentInset?.top));
    list.onScroll?.(e);
  };
  const onScrollEndDrag = (e: ScrollEvent) => {
    if (dragging.current) {
      dragging.current = false;
      if (mark.current?.release()) onRefresh();
    }
    list.onScrollEndDrag?.(e);
  };
  return (
    <View ref={ref} style={{ flex: 1 }} onLayout={measure} testID="pull-to-refresh">
      <List key={children.key} {...list} onScroll={onScroll} onScrollBeginDrag={onScrollBeginDrag} onScrollEndDrag={onScrollEndDrag} scrollEventThrottle={16} alwaysBounceVertical />
      <RefreshMark ref={mark} refreshing={refreshing} top={top} peek={peek} />
    </View>
  );
}
