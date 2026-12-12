/**
 * Paged mode: one page per screen. Swipe, tap the edges, use the arrow keys or the mouse wheel to turn.
 * Right-to-left reverses the direction for Japanese manga. After a chapter's last page comes its end
 * card, then the next chapter's first page.
 *
 * The page on screen is plain state, not a scroll position: only a turn changes it, so a window that
 * changes size (a phone's address bar, the status bar coming and going) can never move the reader.
 * A page much longer than the screen (a webtoon strip) is shown as wide as the screen allows and
 * scrolls inside its page; turning first scrolls through it. On iOS a page can be pinch-zoomed.
 */
import { Image } from 'expo-image';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
  type ViewInstance,
} from 'react-native';

import { meter } from '@/shared/lib/connection';
import { isTall, pageHeight, Place, StripItem, tapZone } from '../model/layout';

import type { ReaderHandle } from './VerticalReader';
import { t } from '@/shared/i18n/i18n';

type PageItem = StripItem & { kind: 'page' };
type EndItem = StripItem & { kind: 'end' };

type Props = {
  items: StripItem[];
  source: (item: PageItem) => { uri: string; cacheKey?: string; headers?: Record<string, string> };
  width: number;
  height: number;
  /** Long pages are at most this wide (0 = the screen width). */
  maxWidth: number;
  rtl: boolean;
  /** Where to open: an item and how far into it (0 to 1, for a long page). */
  start: { index: number; offset: number };
  tapToTurn: boolean;
  renderEnd: (item: EndItem) => React.ReactElement;
  onPlace: (place: Place) => void;
  /** A tap in the middle (or anywhere, without tap to turn): show or hide the menu. */
  onTap: () => void;
  /** Turning back before the first page. */
  onEdge: (dir: 'prev') => void;
  onScrollStart: () => void;
};

/** A long page's scroll view, as the pager drives it. */
type Scroller = { y: number; contentHeight: number; scrollTo: (y: number, animated: boolean) => void };

const SlotPage = memo(function SlotPage({
  item,
  width,
  height,
  pageWidth,
  tall,
  contentHeight,
  initialY,
  source,
  onPress,
  register,
  onY,
  zoomed,
}: {
  item: PageItem;
  width: number;
  height: number;
  pageWidth: number;
  tall: boolean;
  contentHeight: number;
  initialY: number;
  source: Props['source'];
  onPress: (pageX: number) => void;
  register: (key: string, s: Scroller | null) => void;
  onY: (key: string, y: number) => void;
  zoomed: React.RefObject<boolean>;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const state = useRef<Scroller>({
    y: initialY,
    contentHeight,
    scrollTo: (y, animated) => scroll.current?.scrollTo({ y, animated }),
  });
  const { key } = item;

  useEffect(() => {
    if (!tall) return;
    register(key, state.current);
    return () => register(key, null);
  }, [tall, key, register]);

  // Open a long page where it should (its saved place, or its end when coming back to it), and keep
  // the same place when its height changes with the screen.
  const shownHeight = useRef<number | null>(null);
  useEffect(() => {
    if (!tall) return;
    const s = state.current;
    const before = shownHeight.current;
    const y = before === null ? initialY : (s.y / before) * contentHeight;
    shownHeight.current = contentHeight;
    s.contentHeight = contentHeight;
    s.y = Math.max(0, Math.min(y, contentHeight - height));
    const id = setTimeout(() => s.scrollTo(s.y, false), 0);
    return () => clearTimeout(id);
    // initialY is only for the first time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tall, contentHeight, height]);

  const image = (
    <Image
      source={source(item)}
      style={tall ? { width: pageWidth, height: contentHeight, alignSelf: 'center' } : StyleSheet.absoluteFill}
      contentFit="contain"
      cachePolicy="disk"
      recyclingKey={item.key}
      transition={0}
      onLoadStart={() => meter.start(item.key)}
      onProgress={(e) => meter.progress(item.key, e.total)}
      onLoad={(e) => meter.end(item.key, e.cacheType)}
      accessibilityLabel={t('Page {n}', { n: item.page + 1 })}
    />
  );
  const testID = item.seg === 0 ? `page-${item.page}` : `page-${item.seg}-${item.page}`;

  if (tall) {
    return (
      <ScrollView
        ref={scroll}
        style={{ width, height }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
          state.current.y = e.nativeEvent.contentOffset.y;
          onY(key, state.current.y);
        }}>
        <Pressable testID={testID} style={{ width, height: contentHeight }} onPress={(e) => onPress(e.nativeEvent.pageX)}>
          {image}
        </Pressable>
      </ScrollView>
    );
  }
  return (
    <ScrollView
      style={{ width, height }}
      contentContainerStyle={{ width, height }}
      maximumZoomScale={3}
      minimumZoomScale={1}
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      scrollEnabled={Platform.OS === 'ios'}
      onScroll={Platform.OS === 'ios' ? (e) => (zoomed.current = (e.nativeEvent.zoomScale ?? 1) > 1.01) : undefined}
      scrollEventThrottle={64}>
      <Pressable testID={testID} style={{ width, height }} onPress={(e) => onPress(e.nativeEvent.pageX)}>
        {image}
      </Pressable>
    </ScrollView>
  );
});

export const PagedReader = forwardRef<ReaderHandle, Props>(function PagedReader(
  { items, source, width, height, maxWidth, rtl, start, tapToTurn, renderEnd, onPlace, onTap, onEdge, onScrollStart },
  ref,
) {
  const [index, setIndex] = useState(() => Math.min(Math.max(start.index, 0), Math.max(0, items.length - 1)));
  /** The item opened at its saved place; once the reader turns, pages open at their start (or end, going back). */
  const [opened, setOpened] = useState(index);
  const drag = useRef(new Animated.Value(0)).current;
  const animating = useRef(false);
  const zoomed = useRef(false);
  /** Turned past the last item while the next chapter was still on its way: turn once it is here. */
  const pending = useRef(false);
  const scrollers = useRef(new Map<string, Scroller>());
  const sign = rtl ? -1 : 1; // where the next page lies: right (left to right) or left
  const pageWidth = maxWidth > 0 ? Math.min(width, maxWidth) : width;

  const geometry = useCallback(
    (it: StripItem | undefined) => {
      if (!it || it.kind !== 'page') return { tall: false, contentHeight: height };
      const tall = isTall(it.data, pageWidth, height);
      return { tall, contentHeight: tall ? pageHeight(it.data, pageWidth) : height };
    },
    [pageWidth, height],
  );

  // what the handlers need without being made again on every page
  const live = useRef({ index, items, width, sign, geometry, onPlace, onEdge, onScrollStart });
  useLayoutEffect(() => {
    live.current = { index, items, width, sign, geometry, onPlace, onEdge, onScrollStart };
  });

  // A new page is on screen: back to no drag before it is drawn.
  useLayoutEffect(() => {
    drag.setValue(0);
    zoomed.current = false;
  }, [index, drag]);

  const report = useCallback((i: number, y?: number) => {
    const { items: its, geometry: geo, onPlace: place } = live.current;
    const it = its[i];
    const { tall, contentHeight } = geo(it);
    if (!tall) {
      place({ index: i, offset: 0, reading: i, seen: i });
      return;
    }
    const top = y ?? scrollers.current.get(it.key)?.y ?? 0;
    const viewport = height;
    place({
      index: i,
      offset: Math.min(1, Math.max(0, top / contentHeight)),
      reading: i,
      seen: top + viewport >= contentHeight - 2 ? i : i - 1,
    });
  }, [height]);

  // Each page turned to (and the items growing: the next chapter came in) is a new place.
  useEffect(() => {
    report(index);
  }, [index, items.length, report]);

  const onY = useCallback(
    (key: string, y: number) => {
      const { items: its, index: i } = live.current;
      if (its[i]?.key === key) report(i, y);
    },
    [report],
  );
  const register = useCallback((key: string, s: Scroller | null) => {
    if (s) scrollers.current.set(key, s);
    else scrollers.current.delete(key);
  }, []);

  const slide = useCallback(
    (target: number, animated: boolean) => {
      const { index: i, width: w, sign: sg } = live.current;
      setOpened(-1);
      if (!animated) {
        setIndex(target);
        return;
      }
      animating.current = true;
      Animated.timing(drag, {
        toValue: -(target - i) * w * sg,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start(() => {
        animating.current = false;
        setIndex(target);
      });
    },
    [drag],
  );

  const springBack = useCallback(() => {
    Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 0, speed: 20 }).start();
  }, [drag]);

  /** Turn a page. A long page scrolls a screen at a time first. */
  const turn = useCallback(
    (dir: 'prev' | 'next', animated = Platform.OS !== 'web') => {
      if (animating.current) return;
      const { index: i, items: its, geometry: geo, onEdge: edge } = live.current;
      const it = its[i];
      const { tall, contentHeight } = geo(it);
      const s = it ? scrollers.current.get(it.key) : undefined;
      if (tall && s) {
        const step = height * 0.85;
        // s.y moves right away, so quick presses add up before the scroll events come in
        if (dir === 'next' && s.y + height < contentHeight - 2) {
          s.y = Math.min(s.y + step, contentHeight - height);
          s.scrollTo(s.y, animated);
          return;
        }
        if (dir === 'prev' && s.y > 2) {
          s.y = Math.max(0, s.y - step);
          s.scrollTo(s.y, animated);
          return;
        }
      }
      const target = i + (dir === 'next' ? 1 : -1);
      pending.current = false;
      if (target < 0) edge('prev');
      else if (target < its.length) slide(target, animated);
      else pending.current = its[i]?.kind === 'end'; // the next chapter may still be loading
    },
    [height, slide],
  );

  useImperativeHandle(ref, () => ({ go: (dir) => turn(dir), toItem: (i) => slide(i, false) }), [turn, slide]);

  useEffect(() => {
    if (!pending.current || index + 1 >= items.length) return;
    pending.current = false;
    slide(index + 1, false);
  }, [items.length, index, slide]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          !animating.current && !zoomed.current && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderGrant: () => live.current.onScrollStart(),
        onPanResponderMove: (_, g) => {
          const { index: i, items: its, sign: sg } = live.current;
          const next = g.dx * sg < 0;
          const can = next ? i + 1 < its.length : i > 0;
          drag.setValue(can ? g.dx : g.dx * 0.25);
        },
        onPanResponderRelease: (_, g) => {
          const { index: i, items: its, sign: sg, width: w } = live.current;
          const next = g.dx * sg < 0;
          const far = Math.abs(g.dx) > w * 0.18 || Math.abs(g.vx) > 0.35;
          const target = i + (next ? 1 : -1);
          if (far && target >= 0 && target < its.length) slide(target, true);
          else {
            springBack();
            if (far && target < 0) live.current.onEdge('prev');
          }
        },
        onPanResponderTerminate: () => springBack(),
        onPanResponderTerminationRequest: () => false,
      }),
    [drag, slide, springBack],
  );

  // The mouse wheel and trackpad turn pages too (a long page scrolls with them instead). One turn per
  // gesture: a trackpad keeps sending wheel events for a while after a swipe.
  const box = useRef<ViewInstance>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = box.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      const now = Date.now();
      const fresh = now - last > 250;
      last = now;
      const { index: i, items: its, geometry: geo, sign: sg } = live.current;
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!horizontal && geo(its[i]).tall) return; // the long page scrolls
      e.preventDefault();
      if (!fresh) return;
      const d = horizontal ? e.deltaX * sg : e.deltaY;
      if (Math.abs(d) < 4) return;
      turn(d > 0 ? 'next' : 'prev', false);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [turn]);

  const onPress = useCallback(
    (pageX: number) => {
      const zone = tapToTurn ? tapZone(pageX, width, rtl) : 'menu';
      if (zone === 'menu') onTap();
      else turn(zone);
    },
    [tapToTurn, width, rtl, onTap, turn],
  );

  const slots: number[] = [];
  for (let k = index - 1; k <= index + 1; k++) if (k >= 0 && k < items.length) slots.push(k);

  return (
    <View ref={box} testID="paged-reader" style={{ flex: 1, overflow: 'hidden' }} {...pan.panHandlers}>
      {slots.map((k) => {
        const it = items[k];
        const { tall, contentHeight } = geometry(it);
        const initialY = k === opened ? start.offset * contentHeight : k < index ? contentHeight - height : 0;
        return (
          <Animated.View
            key={it.key}
            testID={k === index ? 'paged-current' : undefined}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width,
              height,
              transform: [{ translateX: Animated.add(drag, (k - index) * width * sign) }],
            }}>
            {it.kind === 'end' ? (
              <Pressable testID={`end-slot-${it.seg}`} style={{ width, height, justifyContent: 'center' }} onPress={(e) => onPress(e.nativeEvent.pageX)}>
                {renderEnd(it)}
              </Pressable>
            ) : (
              <SlotPage
                item={it}
                width={width}
                height={height}
                pageWidth={pageWidth}
                tall={tall}
                contentHeight={contentHeight}
                initialY={initialY}
                source={source}
                onPress={onPress}
                register={register}
                onY={onY}
                zoomed={zoomed}
              />
            )}
          </Animated.View>
        );
      })}
    </View>
  );
});
