/**
 * Webtoon mode: every page in one vertical strip, as wide as the screen (capped on large screens), each
 * chapter followed by its end card and, once it is near, the next chapter: scrolling just goes on.
 * Page sizes come from the server, so the strip has its final height before any image loads and the
 * saved place (a page and how far into it) opens exactly. Tapping anywhere shows or hides the menu;
 * the page edges do not turn anything here, scrolling does.
 */
import { Image } from 'expo-image';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { FlatList, NativeScrollEvent, NativeSyntheticEvent, Pressable, View } from 'react-native';

import { meter } from '@/shared/lib/connection';
import { offsets, pageHeight, Place, placeIn, scrollFor, StripItem } from '../model/layout';
import { t } from '@/shared/i18n/i18n';

export type ReaderHandle = {
  /** Paged mode: turn a page (a long page scrolls first). Vertical mode: scroll most of a screen. */
  go: (dir: 'prev' | 'next') => void;
  /** Show an item from its start. */
  toItem: (index: number) => void;
};

type Props = {
  items: StripItem[];
  source: (item: StripItem & { kind: 'page' }) => { uri: string; cacheKey?: string; headers?: Record<string, string> };
  width: number;
  height: number;
  maxWidth: number;
  gap: number;
  /** Where to open: an item and how far into it (0 to 1). */
  start: { index: number; offset: number };
  /** Height of an end card. */
  endHeight: (item: StripItem & { kind: 'end' }) => number;
  renderEnd: (item: StripItem & { kind: 'end' }) => React.ReactElement;
  onPlace: (place: Place) => void;
  onTap: () => void;
  onScrollStart: () => void;
};

export const VerticalReader = forwardRef<ReaderHandle, Props>(function VerticalReader(
  { items, source, width, height, maxWidth, gap, start, endHeight, renderEnd, onPlace, onTap, onScrollStart },
  ref,
) {
  const list = useRef<FlatList<StripItem>>(null);
  const [loadedSizes, setLoadedSizes] = useState<Record<string, { w: number; h: number }>>({});
  const pageWidth = maxWidth > 0 ? Math.min(width, maxWidth) : width;
  const heights = useMemo(
    () =>
      items.map((it) => {
        if (it.kind === 'end') return endHeight(it);
        const s = loadedSizes[it.key];
        return pageHeight(s ? { width: s.w, height: s.h } : it.data, pageWidth);
      }),
    [items, pageWidth, loadedSizes, endHeight],
  );
  const tops = useMemo(() => offsets(heights, gap), [heights, gap]);
  const scrollY = useRef(0);
  const viewport = useRef(height);
  /** The last place reported: kept when the strip changes size above it (rotation, a page of unknown size). */
  const place = useRef<{ index: number; offset: number }>(start);
  /**
   * Scroll position being restored. Until the list gets there, scroll events are not reading (at first
   * nothing is known yet: the list starts at the top, which is not where the reader was).
   */
  const restoring = useRef<number | null>(Number.POSITIVE_INFINITY);
  const geometry = useRef({ tops, heights });
  useEffect(() => {
    geometry.current = { tops, heights };
  }, [tops, heights]);

  /** The last scroll position the list reported, also while restoring. */
  const seenY = useRef(0);
  const reportRef = useRef<() => void>(() => {});
  const scrollStartRef = useRef(onScrollStart);
  useEffect(() => {
    scrollStartRef.current = onScrollStart;
  }, [onScrollStart]);

  // a restore's late check must not report a place after this reader is gone (switched to paged mode)
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** The reader dragged the strip since the last restore began: their place wins over the saved one. */
  const dragged = useRef(false);
  /** A scroll event came in since the restore began (the list moved: by the restore, or by the reader). */
  const moved = useRef(false);
  const restore = useCallback(() => {
    const { tops: t, heights: h } = geometry.current;
    const y = scrollFor(t, h, place.current.index, place.current.offset);
    restoring.current = y;
    dragged.current = false;
    moved.current = false;
    list.current?.scrollToOffset({ offset: y, animated: false });
    // The list may not take the scroll yet (on the phones a list that has not been laid out ignores it),
    // never get there (the strip is shorter), or be there already and send no event. Ask again for a
    // while (1.6.1: once was not enough on the phones, and the reader opened at the first page); once the
    // reader drags, or time is up, whatever is on screen is the place.
    let tries = 0;
    const check = () => {
      if (!mounted.current || restoring.current !== y) return;
      const there = Math.abs(seenY.current - y) <= 2;
      // nothing moved at all: the list did not take the scroll, so ask again
      if (!there && !dragged.current && !moved.current && tries < 12) {
        tries++;
        list.current?.scrollToOffset({ offset: y, animated: false });
        setTimeout(check, 150);
        return;
      }
      restoring.current = null;
      scrollY.current = seenY.current;
      if (Math.abs(seenY.current - y) > 40) scrollStartRef.current(); // the reader scrolled meanwhile
      reportRef.current();
    };
    setTimeout(check, 250);
  }, []);

  // Open at the saved place, and keep it when the width changes or a page above it gets its real size.
  // (When the next chapter is added below, nothing above moves, so nothing happens.)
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

  const report = useCallback(() => {
    const { tops: t, heights: h } = geometry.current;
    const p = placeIn(t, h, scrollY.current, viewport.current);
    place.current = { index: p.index, offset: p.offset };
    onPlace(p);
  }, [onPlace]);
  useEffect(() => {
    reportRef.current = report;
  }, [report]);

  // A strip that grew (the next chapter came in) or shrank below the screen: report again.
  useEffect(() => {
    if (restoring.current === null) report();
  }, [items.length, report]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      seenY.current = y;
      moved.current = true;
      viewport.current = e.nativeEvent.layoutMeasurement.height || height;
      if (restoring.current !== null) {
        if (Math.abs(y - restoring.current) > 2) return; // still on the way to the saved place
        restoring.current = null;
      } else if (Math.abs(y - scrollY.current) > 40) {
        onScrollStart(); // wheel and keyboard scrolling hide the menu too
      }
      scrollY.current = y;
      report();
    },
    [height, onScrollStart, report],
  );

  useImperativeHandle(
    ref,
    () => ({
      go: (dir) => {
        const by = height * 0.85 * (dir === 'next' ? 1 : -1);
        list.current?.scrollToOffset({ offset: Math.max(0, scrollY.current + by), animated: true });
      },
      toItem: (i) => list.current?.scrollToOffset({ offset: tops[i] ?? 0, animated: false }),
    }),
    [height, tops],
  );

  const getItemLayout = useCallback((_: unknown, index: number) => ({ length: heights[index] + gap, offset: tops[index], index }), [heights, tops, gap]);

  return (
    <FlatList
      ref={list}
      testID="vertical-reader"
      data={items}
      keyExtractor={(it) => it.key}
      getItemLayout={getItemLayout}
      initialNumToRender={3}
      maxToRenderPerBatch={4}
      windowSize={7}
      onScroll={onScroll}
      onScrollBeginDrag={() => {
        dragged.current = true;
        onScrollStart();
      }}
      onLayout={() => {
        // laid out at last: the saved place can be scrolled to now
        if (restoring.current !== null && Number.isFinite(restoring.current)) list.current?.scrollToOffset({ offset: restoring.current, animated: false });
      }}
      scrollEventThrottle={32}
      renderItem={({ item, index }) =>
        item.kind === 'end' ? (
          <View style={{ width, height: heights[index], marginBottom: gap, overflow: 'hidden' }}>{renderEnd(item)}</View>
        ) : (
          // the whole width taps, also the margins beside a page on a wide screen
          <Pressable onPress={onTap} style={{ width, height: heights[index], marginBottom: gap }}>
            <Image
              testID={item.seg === 0 ? `page-${item.page}` : `page-${item.seg}-${item.page}`}
              source={source(item)}
              style={{ width: pageWidth, height: heights[index], alignSelf: 'center' }}
              contentFit="contain"
              recyclingKey={item.key}
              cachePolicy="disk"
              transition={0}
              onLoadStart={() => meter.start(item.key)}
              onProgress={(e) => meter.progress(item.key, e.total)}
              onLoad={(e) => {
                meter.end(item.key, e.cacheType);
                if (!item.data.width || !item.data.height) {
                  const { width: w, height: h } = e.source;
                  if (w && h) setLoadedSizes((s) => (s[item.key] ? s : { ...s, [item.key]: { w, h } }));
                }
              }}
              accessibilityLabel={t('Page {n}', { n: item.page + 1 })}
            />
          </Pressable>
        )
      }
      style={{ flex: 1 }}
      contentContainerStyle={{ minHeight: height }}
    />
  );
});
