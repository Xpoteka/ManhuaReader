/**
 * Paged mode: one page per screen. Swipe, tap the edges, use the arrow keys or the mouse wheel to turn.
 * Right-to-left reverses the direction for Japanese manga. After a chapter's last page comes its end
 * card, then the next chapter's first page.
 *
 * The page on screen is plain state, not a scroll position: only a turn changes it, so a window that
 * changes size (a phone's address bar, the status bar coming and going) can never move the reader.
 * A page much longer than the screen (a webtoon strip) is shown as wide as the screen allows and
 * scrolls inside its page; turning first scrolls through it. A page can be pinch-zoomed: on iOS by the
 * system's scroll view, on Android with the gestures here (1.49.0), where a double tap zooms too.
 *
 * Swipe transitions run on Reanimated shared values (and Gesture.Pan on native UI thread) so page
 * turns stay smooth even while the next scan decodes.
 */
import { forwardRef, memo, type ReactNode, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import {
  type GestureResponderEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, type SharedValue, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { clampTo, pictureSize, reach, TAP_ZOOM, type Zoom, ZOOM_SNAP, zoomAround } from '../model/zoom';
import { isTall, pagedSlices, pageHeight, Place, StripItem, tapZone } from '../model/layout';
import { type Tap, useDoubleTap } from '../hooks/useDoubleTap';
import type { PageSlice } from '../model/types';
import type { PageSource } from '../services/pageSource';
import { PageImage } from './PageImage';
import type { ReaderHandle } from './VerticalReader';

type PageItem = StripItem & { kind: 'page' };
type EndItem = StripItem & { kind: 'end' };

type Props = {
  items: StripItem[];
  /** The page's picture: the same object every time for the same page. */
  source: (item: PageItem) => PageSource;
  /** Optional slice source builder for tall sliced pages rendered inside SlotPage's ScrollView. */
  sliceSource?: (item: PageItem, slice: Extract<PageSlice, { kind: 'img' }>) => PageSource;
  width: number;
  height: number;
  /** Long pages are at most this wide (0 = the screen width). */
  maxWidth: number;
  rtl: boolean;
  darkPaper?: boolean;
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
  /** Called once a page picture finishes loading (stable callback). */
  onPageLoaded?: (key: string) => void;
};

/** A long page's scroll view, as the pager drives it. */
type Scroller = { y: number; contentHeight: number; scrollTo: (y: number, animated: boolean) => void };

const SLIDE_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };
const SPRING_BACK = { damping: 24, stiffness: 320, mass: 0.8 };

/** The apps zoom by themselves only on iOS; a browser zooms the whole page. */
const ZOOMS = Platform.OS === 'android';
const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };

/** The page on screen, zoomed (Android). */
const Zoomable = memo(function Zoomable({ zoom, width, height, children }: { zoom: SharedValue<Zoom>; width: number; height: number; children: ReactNode }) {
  const style = useAnimatedStyle(() => {
    const z = zoom.get();
    return { transform: [{ translateX: z.x }, { translateY: z.y }, { scale: z.scale }] };
  }, [zoom]);
  return <Animated.View style={[{ width, height }, style]}>{children}</Animated.View>;
});

const SlotFrame = memo(function SlotFrame({
  drag,
  offset,
  width,
  height,
  testID,
  children,
}: {
  drag: SharedValue<number>;
  offset: number;
  width: number;
  height: number;
  testID?: string;
  children: ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(
    () => ({
      transform: [{ translateX: drag.get() + offset }],
    }),
    [drag, offset],
  );
  return (
    <Animated.View
      testID={testID}
      style={[
        {
          position: 'absolute',
          top: 0,
          left: 0,
          width,
          height,
        },
        animatedStyle,
      ]}>
      {children}
    </Animated.View>
  );
});

const SlotPage = memo(function SlotPage({
  item,
  src,
  sliceSource,
  width,
  height,
  pageWidth,
  tall,
  darkPaper,
  contentHeight,
  initialY,
  onPress,
  zoom,
  register,
  onY,
  zoomed,
  onPageLoaded,
}: {
  item: PageItem;
  src?: PageSource;
  sliceSource?: (item: PageItem, slice: Extract<PageSlice, { kind: 'img' }>) => PageSource;
  width: number;
  height: number;
  pageWidth: number;
  tall: boolean;
  darkPaper?: boolean;
  contentHeight: number;
  initialY: number;
  onPress: (pageX: number, pageY: number, loaded: boolean) => void;
  /** The zoom, for the page on screen (Android). */
  zoom?: SharedValue<Zoom>;
  register: (key: string, s: Scroller | null) => void;
  onY: (key: string, y: number) => void;
  zoomed: SharedValue<boolean>;
  onPageLoaded?: (key: string) => void;
}) {
  useLanguageStamp(); // its texts follow the language
  const scroll = useRef<ScrollViewInstance>(null);
  const state = useRef<Scroller>({
    y: initialY,
    contentHeight,
    scrollTo: (y, animated) => scroll.current?.scrollTo({ y, animated }),
  });
  const { key } = item;
  const uri = src?.uri ?? null;
  const loadedUri = useRef<string | null>(null);
  useEffect(() => {
    if (loadedUri.current !== uri) loadedUri.current = null;
  }, [uri]);
  const handleLoaded = useCallback(
    (loadedKey: string) => {
      loadedUri.current = uri;
      onPageLoaded?.(loadedKey);
    },
    [uri, onPageLoaded],
  );
  const handlePress = useCallback(
    (e: GestureResponderEvent) => {
      onPress(e.nativeEvent.pageX, e.nativeEvent.pageY, uri !== null && loadedUri.current === uri);
    },
    [onPress, uri],
  );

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

  // drawn on its own (PageImage): turning pages doesn't load the pictures of the pages beside again
  const slices = sliceSource ? pagedSlices(item, pageWidth, height) : null;
  const image = slices ? (
    <View style={{ width: pageWidth, alignSelf: 'center' }}>
      {slices.map((sl, idx) => {
        const sh = Math.max(1, Math.round((pageWidth * sl.h) / item.data.width!));
        if (sl.kind === 'gutter') return <View key={`g-${idx}`} style={{ width: pageWidth, height: sh, backgroundColor: sl.color }} />;
        return (
          <PageImage
            key={`s-${sl.slice}`}
            itemKey={`${key}:s${sl.slice}`}
            page={item.page}
            src={sliceSource!(item, sl)}
            thumbhash={sl.thumbhash}
            darkPaper={darkPaper}
            width={pageWidth}
            height={sh}
            isSlice
            onLoaded={onPageLoaded}
          />
        );
      })}
    </View>
  ) : tall ? (
    <PageImage itemKey={key} page={item.page} src={src!} thumbhash={item.data.thumbhash} darkPaper={darkPaper} width={pageWidth} height={contentHeight} onLoaded={handleLoaded} />
  ) : (
    <PageImage itemKey={key} page={item.page} src={src!} thumbhash={item.data.thumbhash} darkPaper={darkPaper} onLoaded={handleLoaded} />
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
        <Pressable testID={testID} style={{ width, height: contentHeight }} onPress={handlePress}>
          {image}
        </Pressable>
      </ScrollView>
    );
  }
  if (ZOOMS) {
    const pressable = (
      <Pressable testID={testID} style={{ width, height }} onPress={handlePress}>
        {image}
      </Pressable>
    );
    return zoom ? (
      <Zoomable zoom={zoom} width={width} height={height}>
        {pressable}
      </Zoomable>
    ) : (
      pressable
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
      onScroll={Platform.OS === 'ios' ? (e) => zoomed.set((e.nativeEvent.zoomScale ?? 1) > 1.01) : undefined}
      scrollEventThrottle={64}>
      <Pressable testID={testID} style={{ width, height }} onPress={handlePress}>
        {image}
      </Pressable>
    </ScrollView>
  );
});

export const PagedReader = memo(
  forwardRef<ReaderHandle, Props>(function PagedReader(
    { items, source, sliceSource, width, height, maxWidth, rtl, darkPaper, start, tapToTurn, renderEnd, onPlace, onTap, onEdge, onScrollStart, onPageLoaded },
    ref,
  ) {
    useLanguageStamp(); // its texts follow the language
    const [index, setIndex] = useState(() => Math.min(Math.max(start.index, 0), Math.max(0, items.length - 1)));
    /** The item opened at its saved place; once the reader turns, pages open at their start (or end, going back). */
    const [opened, setOpened] = useState(index);
    const still = useReducedMotion();
    const drag = useSharedValue(0);
    const animating = useSharedValue(false);
    const zoomed = useSharedValue(false);
    const zoom = useSharedValue<Zoom>(NO_ZOOM);
    const indexSV = useSharedValue(index);
    const countSV = useSharedValue(items.length);
    const widthSV = useSharedValue(width);
    const signSV = useSharedValue(rtl ? -1 : 1);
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
    const live = useRef({ index, items, width, sign, geometry, onPlace, onEdge, onScrollStart, still });
    useLayoutEffect(() => {
      live.current = { index, items, width, sign, geometry, onPlace, onEdge, onScrollStart, still };
      indexSV.set(index);
      countSV.set(items.length);
      widthSV.set(width);
      signSV.set(sign);
    });

    // A new page is on screen: back to no drag before it is drawn.
    useLayoutEffect(() => {
      drag.set(0);
      zoomed.set(false);
      zoom.set(NO_ZOOM);
    }, [index, drag, zoomed, zoom]);

    const report = useCallback(
      (i: number, y?: number) => {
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
      },
      [height],
    );

    // Each page turned to (and the items growing: the next chapter came in) is a new place.
    // Layout effect keeps the parent's page indicator synchronized with live.current.index before the next key event.
    useLayoutEffect(() => {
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

    const finishSlide = useCallback((target: number) => {
      setOpened(-1);
      setIndex(target);
    }, []);

    const slide = useCallback(
      (target: number, animated: boolean) => {
        const { index: i, width: w, sign: sg, still: reduced } = live.current;
        setOpened(-1);
        if (!animated || reduced) {
          animating.set(false);
          setIndex(target);
          return;
        }
        animating.set(true);
        const to = -(target - i) * w * sg;
        drag.set(
          withTiming(to, SLIDE_TIMING, (done) => {
            animating.set(false);
            if (done) scheduleOnRN(finishSlide, target);
          }),
        );
      },
      [drag, animating, finishSlide],
    );

    const springBack = useCallback(() => {
      drag.set(live.current.still ? 0 : withSpring(0, SPRING_BACK));
    }, [drag]);

    const notifyScrollStart = useCallback(() => live.current.onScrollStart(), []);
    const notifyPrevEdge = useCallback(() => live.current.onEdge('prev'), []);

    /** Turn a page. A long page scrolls a screen at a time first. */
    const turn = useCallback(
      (dir: 'prev' | 'next', animated = Platform.OS !== 'web') => {
        if (animating.get()) return;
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
      [height, slide, animating],
    );

    useImperativeHandle(ref, () => ({ go: (dir) => turn(dir), toItem: (i) => slide(i, false) }), [turn, slide]);

    useEffect(() => {
      if (!pending.current || index + 1 >= items.length) return;
      pending.current = false;
      slide(index + 1, false);
    }, [items.length, index, slide]);

    // Native (iOS/Android): 100% UI-thread pan gesture via RNGH + Reanimated worklets
    const nativePan = useMemo(() => {
      const pan = Gesture.Pan()
          .activeOffsetX([-12, 12])
          .failOffsetY([-12, 12])
          .onStart(() => {
            if (animating.get() || zoomed.get()) return;
            scheduleOnRN(notifyScrollStart);
          })
          .onUpdate((e) => {
            if (animating.get() || zoomed.get()) return;
            const i = indexSV.get();
            const len = countSV.get();
            const sg = signSV.get();
            const next = e.translationX * sg < 0;
            const can = next ? i + 1 < len : i > 0;
            drag.set(can ? e.translationX : e.translationX * 0.25);
          })
          .onEnd((e) => {
            if (animating.get() || zoomed.get()) return;
            const i = indexSV.get();
            const len = countSV.get();
            const sg = signSV.get();
            const w = widthSV.get();
            const dx = e.translationX;
            const vx = e.velocityX / 1000;
            const next = dx * sg < 0;
            const far = Math.abs(dx) > w * 0.18 || Math.abs(vx) > 0.35;
            const target = i + (next ? 1 : -1);
            if (far && target >= 0 && target < len) {
              if (still) {
                scheduleOnRN(finishSlide, target);
              } else {
                animating.set(true);
                drag.set(
                  withTiming(-(target - i) * w * sg, SLIDE_TIMING, (done) => {
                    animating.set(false);
                    if (done) scheduleOnRN(finishSlide, target);
                  }),
                );
              }
            } else {
              drag.set(still ? 0 : withSpring(0, SPRING_BACK));
              if (far && target < 0) scheduleOnRN(notifyPrevEdge);
            }
          });
      // two fingers zoom, and a zoomed page is dragged (below)
      if (ZOOMS)
        pan.maxPointers(1).onTouchesDown((_, m) => {
          if (zoomed.get()) m.fail();
        });
      return pan;
    }, [animating, zoomed, indexSV, countSV, signSV, widthSV, drag, still, finishSlide, notifyScrollStart, notifyPrevEdge]);

    // Android: spread two fingers to zoom, drag a zoomed page (1.49.0)
    const current = items[index];
    const picture = useMemo(() => pictureSize(current?.kind === 'page' ? current.data : null, width, height), [current, width, height]);
    const zoomable = ZOOMS && current?.kind === 'page' && !geometry(current).tall;
    const from = useSharedValue<Zoom & { fx: number; fy: number }>({ ...NO_ZOOM, fx: 0, fy: 0 });
    const gesture = useMemo(() => {
      if (!ZOOMS) return nativePan;
      const screen = { w: width, h: height };
      const pinch = Gesture.Pinch()
        .enabled(zoomable)
        .onStart((e) => {
          from.set({ ...zoom.get(), fx: e.focalX, fy: e.focalY });
          scheduleOnRN(notifyScrollStart);
        })
        .onUpdate((e) => {
          if (animating.get() || e.numberOfPointers < 2) return;
          const f = from.get();
          const z = zoomAround(f, e.scale, { x: f.fx, y: f.fy }, { x: e.focalX, y: e.focalY }, screen, picture);
          zoom.set(z);
          zoomed.set(z.scale > 1.01);
        })
        .onEnd(() => {
          if (zoom.get().scale >= ZOOM_SNAP) return;
          zoomed.set(false);
          zoom.set(still ? NO_ZOOM : withTiming(NO_ZOOM, SLIDE_TIMING));
        });
      const move = Gesture.Pan()
        .enabled(zoomable)
        .maxPointers(1)
        .minDistance(6)
        .onTouchesDown((_, m) => {
          if (!zoomed.get()) m.fail();
        })
        .onStart(() => {
          from.set({ ...zoom.get(), fx: 0, fy: 0 });
        })
        .onUpdate((e) => {
          const f = from.get();
          zoom.set({
            scale: f.scale,
            x: clampTo(f.x + e.translationX, reach(picture.w, screen.w, f.scale)),
            y: clampTo(f.y + e.translationY, reach(picture.h, screen.h, f.scale)),
          });
        });
      return Gesture.Simultaneous(pinch, Gesture.Race(move, nativePan));
    }, [nativePan, zoomable, width, height, picture, zoom, zoomed, from, animating, still, notifyScrollStart]);

    /** A double tap: closer to where it was, or back. */
    const zoomTo = useCallback(
      (at: Tap) => {
        const near = zoomed.get();
        const z = near ? NO_ZOOM : zoomAround(NO_ZOOM, TAP_ZOOM, at, at, { w: width, h: height }, picture);
        zoomed.set(!near);
        zoom.set(live.current.still ? z : withTiming(z, SLIDE_TIMING));
      },
      [zoomed, zoom, width, height, picture],
    );

    // Web: PanResponder drives the exact same Reanimated shared value so CDP touch swipes work seamlessly
    const webPan = useMemo(
      () =>
        Platform.OS !== 'web'
          ? null
          : PanResponder.create({
              onMoveShouldSetPanResponderCapture: (_, g) =>
                !animating.get() && !zoomed.get() && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
              onPanResponderGrant: () => live.current.onScrollStart(),
              onPanResponderMove: (_, g) => {
                const { index: i, items: its, sign: sg } = live.current;
                const next = g.dx * sg < 0;
                const can = next ? i + 1 < its.length : i > 0;
                drag.set(can ? g.dx : g.dx * 0.25);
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
      [animating, zoomed, drag, slide, springBack],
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

    const onSingle = useCallback(
      ({ x }: Tap) => {
        const zone = tapToTurn ? tapZone(x, width, rtl) : 'menu';
        if (zone === 'menu' || zoomed.get()) onTap(); // a zoomed page stays, whatever is tapped
        else turn(zone);
      },
      [tapToTurn, width, rtl, onTap, turn, zoomed],
    );
    const tap = useDoubleTap(onSingle, zoomTo);
    const onPress = useCallback(
      // at the edges pages turn at once; unloaded pages cannot zoom in (already-zoomed pages still zoom out)
      (x: number, y: number, loaded = false) => {
        const canZoom = zoomable && (zoomed.get() || loaded);
        tap({ x, y }, !canZoom || (tapToTurn && tapZone(x, width, rtl) !== 'menu' && !zoomed.get()));
      },
      [tap, zoomable, tapToTurn, width, rtl, zoomed],
    );

    const slots: number[] = [];
    for (let k = index - 1; k <= index + 1; k++) if (k >= 0 && k < items.length) slots.push(k);

    const content = (
      <View ref={box} testID="paged-reader" style={{ flex: 1, overflow: 'hidden' }} {...(webPan ? webPan.panHandlers : undefined)}>
        {slots.map((k) => {
          const it = items[k];
          const { tall, contentHeight } = geometry(it);
          const initialY = k === opened ? start.offset * contentHeight : k < index ? contentHeight - height : 0;
          return (
            <SlotFrame
              key={it.key}
              drag={drag}
              offset={(k - index) * width * sign}
              width={width}
              height={height}
              testID={k === index ? 'paged-current' : undefined}>
              {it.kind === 'end' ? (
                <Pressable testID={`end-slot-${it.seg}`} style={{ width, height, justifyContent: 'center' }} onPress={(e) => onPress(e.nativeEvent.pageX, e.nativeEvent.pageY, false)}>
                  {renderEnd(it)}
                </Pressable>
              ) : it.kind === 'page' ? (
                <SlotPage
                  item={it}
                  src={sliceSource && pagedSlices(it, pageWidth, height) ? undefined : source(it)}
                  sliceSource={sliceSource}
                  width={width}
                  height={height}
                  pageWidth={pageWidth}
                  tall={tall}
                  darkPaper={darkPaper}
                  contentHeight={contentHeight}
                  initialY={initialY}
                  onPress={onPress}
                  zoom={ZOOMS && k === index ? zoom : undefined}
                  register={register}
                  onY={onY}
                  zoomed={zoomed}
                  onPageLoaded={onPageLoaded}
                />
              ) : null}
            </SlotFrame>
          );
        })}
      </View>
    );

    return Platform.OS === 'web' ? content : <GestureDetector gesture={gesture}>{content}</GestureDetector>;
  }),
);
