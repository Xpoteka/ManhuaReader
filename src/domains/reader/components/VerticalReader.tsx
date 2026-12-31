/**
 * Webtoon mode: every page (or gutter-aligned slice + collapsed zero-byte virtual gutter) in one vertical
 * strip, as wide as the screen (capped on large screens), each chapter followed by its end card and, once
 * near, the next chapter: scrolling just goes on. On Android two fingers or a double tap zoom the strip
 * (1.49.0): it is scaled from its top left corner, so scrolling, the place and the pages stay as they are.
 */
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { FlatList, type GestureResponderEvent, type ListRenderItem, NativeScrollEvent, NativeSyntheticEvent, Platform, Pressable, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { scrollTo, useAnimatedRef, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { holdsPictures, itemGap, offsets, Place, placeIn, readerWindow, scrollFor, stripItemHeight, StripItem } from '../model/layout';
import type { PageSource } from '../services/pageSource';
import { type Tap, useDoubleTap } from '../hooks/useDoubleTap';
import { TAP_ZOOM, ZOOM_SNAP, zoomStrip } from '../model/zoom';
import { PageImage } from './PageImage';

export type ReaderHandle = {
  /** Paged mode: turn a page (a long page scrolls first). Vertical mode: scroll most of a screen. */
  go: (dir: 'prev' | 'next') => void;
  /** Show an item from its start. `quiet`: a jump on the progress bar, which leaves the bars on screen. */
  toItem: (index: number, quiet?: boolean) => void;
};

type Props = {
  items: StripItem[];
  /** The page's picture: the same object every time for the same page (PageImage loads again on a new one). */
  source: (item: StripItem & { kind: 'page' }) => PageSource;
  width: number;
  height: number;
  maxWidth: number;
  gap: number;
  /** Low-luminance OLED night filter for bright white pages. */
  darkPaper?: boolean;
  /** Where to open: an item and how far into it (0 to 1). */
  start: { index: number; offset: number };
  /** Height of an end card. */
  endHeight: (item: StripItem & { kind: 'end' }) => number;
  renderEnd: (item: StripItem & { kind: 'end' }) => React.ReactElement;
  onPlace: (place: Place) => void;
  onTap: () => void;
  onScrollStart: () => void;
  /** Called with vertical scrollY to feed reading-velocity estimation for buffer-driven ABR. */
  onScrollY?: (y: number) => void;
  /** Called once a page picture finishes loading (stable callback). */
  onPageLoaded?: (key: string) => void;
};

export const VerticalReader = memo(
  forwardRef<ReaderHandle, Props>(function VerticalReader(
    { items, source, width, height, maxWidth, gap, darkPaper, start, endHeight, renderEnd, onPlace, onTap, onScrollStart, onScrollY, onPageLoaded },
    ref,
  ) {
    useLanguageStamp(); // its texts follow the language
    /** The apps zoom by themselves only on iOS; a browser zooms the whole page. */
    const zooms = Platform.OS === 'android';
    const list = useRef<FlatList<StripItem>>(null);
    const [loadedSizes, setLoadedSizes] = useState<Record<string, { w: number; h: number }>>({});
    const pageWidth = maxWidth > 0 ? Math.min(width, maxWidth) : width;
    const heights = useMemo(
      () => items.map((it) => (it.kind === 'end' ? endHeight(it) : stripItemHeight(it, pageWidth, it.kind === 'page' ? loadedSizes[it.key] : undefined))),
      [items, pageWidth, loadedSizes, endHeight],
    );
    const itemGaps = useMemo(() => items.map((it) => itemGap(it, gap)), [items, gap]);
    const tops = useMemo(() => offsets(heights, gap, itemGaps), [heights, gap, itemGaps]);
    const scrollY = useRef(0);
    const animatedList = useAnimatedRef<FlatList<StripItem>>();
    const setList = useCallback(
      (l: FlatList<StripItem> | null) => {
        list.current = l;
        if (zooms) animatedList(l);
      },
      [animatedList, zooms],
    );
    const zoom = useSharedValue({ scale: 1, x: 0 });
    const scrolled = useSharedValue(0);
    /** The scale once the fingers are off: what is on screen is that much shorter. */
    const [scale, setScale] = useState(1);
    const scaleRef = useRef(1);
    useEffect(() => {
      scaleRef.current = scale;
    }, [scale]);
    const viewport = useRef(height);
    /** The last place reported: kept when the strip changes size above it (rotation, a page of unknown size). */
    const place = useRef<{ index: number; offset: number }>(start);
    const restoring = useRef<number | null>(Number.POSITIVE_INFINITY);
    const geometry = useRef({ tops, heights });
    useEffect(() => {
      geometry.current = { tops, heights };
    }, [tops, heights]);
    const itemsRef = useRef(items);
    useEffect(() => {
      itemsRef.current = items;
    }, [items]);
    const onSize = useCallback((key: string, w: number, h: number) => {
      setLoadedSizes((s) => (s[key] ? s : { ...s, [key]: { w, h } }));
    }, []);

    const seenY = useRef(0);
    const reportRef = useRef<() => void>(() => {});
    const scrollStartRef = useRef(onScrollStart);
    useEffect(() => {
      scrollStartRef.current = onScrollStart;
    }, [onScrollStart]);

    const mounted = useRef(true);
    const restoreTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        if (restoreTimer.current) clearTimeout(restoreTimer.current);
      };
    }, []);

    const dragged = useRef(false);
    const moved = useRef(false);
    const restore = useCallback(() => {
      if (restoreTimer.current) {
        clearTimeout(restoreTimer.current);
        restoreTimer.current = null;
      }
      const { tops: t, heights: h } = geometry.current;
      const y = scrollFor(t, h, place.current.index, place.current.offset);
      restoring.current = y;
      dragged.current = false;
      moved.current = false;
      list.current?.scrollToOffset({ offset: y, animated: false });
      let tries = 0;
      const check = () => {
        restoreTimer.current = null;
        if (!mounted.current || restoring.current !== y) return;
        const there = Math.abs(seenY.current - y) <= 2;
        if (!there && !dragged.current && !moved.current && tries < 12) {
          tries++;
          list.current?.scrollToOffset({ offset: y, animated: false });
          restoreTimer.current = setTimeout(check, 150);
          return;
        }
        restoring.current = null;
        scrollY.current = seenY.current;
        if (Math.abs(seenY.current - y) > 40) scrollStartRef.current();
        reportRef.current();
      };
      restoreTimer.current = setTimeout(check, 250);
    }, []);

    const placed = useRef<number[] | null>(null);
    useEffect(() => {
      const before = placed.current;
      const upTo = place.current.index + 1;
      if (before && before.slice(0, upTo).every((t, i) => t === tops[i])) {
        placed.current = tops;
        return;
      }
      const id = setTimeout(() => {
        placed.current = geometry.current.tops;
        restore();
      }, 0);
      return () => clearTimeout(id);
    }, [tops, restore]);

    const [readingSeg, setReadingSeg] = useState(() => items[start.index]?.seg ?? 0);
    const report = useCallback(() => {
      const { tops: t, heights: h } = geometry.current;
      const p = placeIn(t, h, scrollY.current, viewport.current);
      place.current = { index: p.index, offset: p.offset };
      const seg = itemsRef.current[p.reading]?.seg;
      if (seg !== undefined) setReadingSeg(seg);
      onPlace(p);
    }, [onPlace]);
    useEffect(() => {
      reportRef.current = report;
    }, [report]);

    useEffect(() => {
      if (restoring.current === null) report();
    }, [items.length, report]);

    const onScroll = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        // the web says "scrolled to 0" a moment after the strip left for the paged reader: not a place (1.49.0)
        if (!mounted.current) return;
        const y = e.nativeEvent.contentOffset.y;
        seenY.current = y;
        moved.current = true;
        if (zooms) scrolled.set(y);
        viewport.current = (e.nativeEvent.layoutMeasurement.height || height) / scaleRef.current;
        if (restoring.current !== null) {
          if (Math.abs(y - restoring.current) > 2) return;
          restoring.current = null;
        } else if (Math.abs(y - scrollY.current) > 40) {
          onScrollStart();
        }
        scrollY.current = y;
        onScrollY?.(y);
        report();
      },
      [height, onScrollStart, onScrollY, report, scrolled, zooms],
    );

    useImperativeHandle(
      ref,
      () => ({
        go: (dir) => {
          const by = ((height * 0.85) / scaleRef.current) * (dir === 'next' ? 1 : -1);
          list.current?.scrollToOffset({ offset: Math.max(0, scrollY.current + by), animated: true });
        },
        toItem: (i, quiet) => {
          const y = tops[i] ?? 0;
          if (quiet) scrollY.current = y; // not a scroll of the reader's, which would hide the bars
          list.current?.scrollToOffset({ offset: y, animated: false });
        },
      }),
      [height, tops],
    );

    const getItemLayout = useCallback((_: unknown, index: number) => ({ length: heights[index] + (itemGaps[index] ?? gap), offset: tops[index], index }), [heights, itemGaps, tops, gap]);

    // a turned screen starts at the strip's own size
    useEffect(() => {
      if (!zooms) return;
      zoom.set({ scale: 1, x: 0 });
      setScale(1);
    }, [width, zoom, zooms]);

    const from = useSharedValue({ scale: 1, x: 0, scroll: 0, fx: 0, fy: 0 });
    const gesture = useMemo(() => {
      if (!zooms) return null;
      const pinch = Gesture.Pinch()
        .onStart((e) => {
          from.set({ ...zoom.get(), scroll: scrolled.get(), fx: e.focalX, fy: e.focalY });
        })
        .onUpdate((e) => {
          if (e.numberOfPointers < 2) return;
          const f = from.get();
          const z = zoomStrip(f, e.scale, { x: f.fx, y: f.fy }, { x: e.focalX, y: e.focalY }, width);
          zoom.set({ scale: z.scale, x: z.x });
          scrolled.set(z.scroll);
          scrollTo(animatedList, 0, z.scroll, false);
        })
        .onEnd((e) => {
          let z = { ...zoom.get(), scroll: scrolled.get() };
          if (z.scale < ZOOM_SNAP) {
            const at = { x: e.focalX, y: e.focalY };
            z = zoomStrip(z, 1 / z.scale, at, at, width);
            zoom.set({ scale: 1, x: 0 });
            scrollTo(animatedList, 0, z.scroll, false);
          }
          scheduleOnRN(setScale, zoom.get().scale);
        });
      // sideways (and then any way) with one finger; up and down is the list's own scrolling
      const move = Gesture.Pan()
        .maxPointers(1)
        .activeOffsetX([-10, 10])
        .failOffsetY([-14, 14])
        .onTouchesDown((_, m) => {
          if (zoom.get().scale <= 1) m.fail();
        })
        .onStart(() => {
          from.set({ ...zoom.get(), scroll: scrolled.get(), fx: 0, fy: 0 });
        })
        .onUpdate((e) => {
          const f = from.get();
          const z = zoomStrip(f, 1, { x: 0, y: 0 }, { x: e.translationX, y: e.translationY }, width);
          zoom.set({ scale: z.scale, x: z.x });
          scrolled.set(z.scroll);
          scrollTo(animatedList, 0, z.scroll, false);
        });
      return Gesture.Race(pinch, move);
    }, [width, zoom, scrolled, from, animatedList, zooms]);
    const zoomStyle = useAnimatedStyle(() => {
      const z = zoom.get();
      return { transform: [{ translateX: z.x }, { scale: z.scale }] };
    }, [zoom]);

    const onSingle = useCallback(() => onTap(), [onTap]);
    const onDouble = useCallback(
      (at: Tap) => {
        const now = zoom.get();
        const z = zoomStrip({ ...now, scroll: seenY.current }, now.scale > 1 ? 1 / now.scale : TAP_ZOOM, at, at, width);
        zoom.set({ scale: z.scale, x: z.x });
        setScale(z.scale);
        list.current?.scrollToOffset({ offset: z.scroll, animated: false });
      },
      [zoom, width],
    );
    const tap = useDoubleTap(onSingle, onDouble);
    // Do not zoom into an unloaded/retrying page (keeps single-tap chrome instant and prevents accidental 2.2x crop).
    // When already zoomed in, allow double-tap anywhere to zoom back out to 1x.
    const onPress = useCallback(
      (e: GestureResponderEvent, loaded: boolean) => {
        const canZoom = zooms && (zoom.get().scale > 1 || loaded);
        tap({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }, !canZoom);
      },
      [tap, zooms, zoom],
    );
    const onGutterPress = useCallback((e: GestureResponderEvent) => onPress(e, true), [onPress]);

    const renderItem = useCallback<ListRenderItem<StripItem>>(
      ({ item, index }) => {
        const mb = itemGaps[index] ?? gap;
        if (item.kind === 'end') {
          return <View style={{ width, height: heights[index], marginBottom: mb, overflow: 'hidden' }}>{renderEnd(item)}</View>;
        }
        if (item.kind === 'gutter') {
          return (
            <Pressable onPress={onGutterPress} style={{ width, height: heights[index], marginBottom: mb, alignItems: 'center' }}>
              <View style={{ width: pageWidth, height: heights[index], backgroundColor: item.color }} />
            </Pressable>
          );
        }
        return (
          <PageCell
            item={item}
            src={holdsPictures(item.seg, readingSeg) ? source(item) : null}
            width={width}
            pageWidth={pageWidth}
            height={heights[index]}
            gap={mb}
            darkPaper={darkPaper}
            onPress={onPress}
            onSize={!item.slice && !(item.data.width && item.data.height) ? onSize : undefined}
            onLoaded={onPageLoaded}
          />
        );
      },
      [width, pageWidth, heights, itemGaps, gap, readingSeg, darkPaper, renderEnd, source, onPress, onGutterPress, onSize, onPageLoaded],
    );

    const strip = (
      <FlatList
        ref={setList}
        testID="vertical-reader"
        data={items}
        keyExtractor={(it) => it.key}
        getItemLayout={getItemLayout}
        initialNumToRender={Platform.OS === 'web' ? 3 : 2}
        maxToRenderPerBatch={Platform.OS === 'web' ? 4 : 2}
        windowSize={readerWindow(Platform.OS)}
        // Keep off-screen windowSize cells attached so Glide measures them and Android Reanimated zoom stays intact
        removeClippedSubviews={false}
        extraData={readingSeg}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          dragged.current = true;
          onScrollStart();
        }}
        onLayout={() => {
          if (restoring.current !== null && Number.isFinite(restoring.current)) list.current?.scrollToOffset({ offset: restoring.current, animated: false });
        }}
        scrollEventThrottle={32}
        renderItem={renderItem}
        style={{ flex: 1 }}
        // zoomed, the screen shows only the upper part of the list: room to bring its end up there
        contentContainerStyle={{ minHeight: height, paddingBottom: scale > 1 ? height * (1 - 1 / scale) : 0 }}
      />
    );
    if (!gesture) return strip;
    return (
      <GestureDetector gesture={gesture}>
        <View style={{ flex: 1, overflow: 'hidden' }}>
          <Animated.View style={[{ flex: 1, transformOrigin: 'top left' }, zoomStyle]}>{strip}</Animated.View>
        </View>
      </GestureDetector>
    );
  }),
);

const PageCell = memo(function PageCell({
  item,
  src,
  width,
  pageWidth,
  height,
  gap,
  darkPaper,
  onPress,
  onSize,
  onLoaded,
}: {
  item: StripItem & { kind: 'page' };
  src: PageSource | null;
  width: number;
  pageWidth: number;
  height: number;
  gap: number;
  darkPaper?: boolean;
  onPress: (e: GestureResponderEvent, loaded: boolean) => void;
  onSize?: (key: string, w: number, h: number) => void;
  onLoaded?: (key: string) => void;
}) {
  const isFirstSlice = !item.slice || item.slice.index === 0;
  const baseId = item.seg === 0 ? `page-${item.page}` : `page-${item.seg}-${item.page}`;
  const testID = isFirstSlice ? baseId : `${baseId}-s${item.slice!.index}`;
  const thumbhash = item.slice?.thumbhash ?? item.data.thumbhash;
  const uri = src?.uri ?? null;
  const loadedUri = useRef<string | null>(null);
  useEffect(() => {
    if (loadedUri.current !== uri) loadedUri.current = null;
  }, [uri]);
  const handleLoaded = useCallback(
    (key: string) => {
      loadedUri.current = uri;
      onLoaded?.(key);
    },
    [uri, onLoaded],
  );
  const handlePress = useCallback(
    (e: GestureResponderEvent) => {
      onPress(e, uri !== null && loadedUri.current === uri);
    },
    [onPress, uri],
  );

  return (
    <Pressable onPress={handlePress} style={{ width, height, marginBottom: gap }}>
      {src ? (
        <PageImage
          itemKey={item.key}
          page={item.page}
          src={src}
          thumbhash={thumbhash}
          darkPaper={darkPaper}
          width={pageWidth}
          height={height}
          isSlice={!!item.slice}
          testID={testID}
          onSize={onSize}
          onLoaded={handleLoaded}
        />
      ) : null}
    </Pressable>
  );
});
