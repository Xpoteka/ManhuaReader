/**
 * Webtoon mode: every page in one vertical strip, as wide as the screen (capped on large screens).
 * Page sizes come from the server, so the strip has its final height before any image loads and
 * the saved position opens exactly.
 */
import { Image } from 'expo-image';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { FlatList, NativeScrollEvent, NativeSyntheticEvent, Pressable, StyleSheet } from 'react-native';

import type { Page } from '@/lib/api';
import { offsets, pageAt, pageHeight, tapZone, Zone } from '@/lib/layout';

export type ReaderHandle = { go: (dir: 'prev' | 'next') => void; toPage: (i: number) => void };

type Props = {
  pages: Page[];
  source: (p: Page) => { uri: string; cacheKey?: string };
  width: number;
  height: number;
  maxWidth: number;
  gap: number;
  start: number;
  tapToTurn: boolean;
  onPage: (i: number) => void;
  onTap: (zone: Zone) => void;
  onScrollStart: () => void;
  footer: React.ReactElement;
};

export const VerticalReader = forwardRef<ReaderHandle, Props>(function VerticalReader(
  { pages, source, width, height, maxWidth, gap, start, tapToTurn, onPage, onTap, onScrollStart, footer },
  ref,
) {
  const list = useRef<FlatList<Page>>(null);
  const [loadedSizes, setLoadedSizes] = useState<Record<number, { w: number; h: number }>>({});
  const pageWidth = maxWidth > 0 ? Math.min(width, maxWidth) : width;
  const heights = useMemo(
    () =>
      pages.map((p, i) => {
        const s = loadedSizes[i];
        return pageHeight(s ? { width: s.w, height: s.h } : p, pageWidth);
      }),
    [pages, pageWidth, loadedSizes],
  );
  const tops = useMemo(() => offsets(heights, gap), [heights, gap]);
  const scrollY = useRef(0);
  const current = useRef(start);

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({ length: heights[index] + gap, offset: tops[index], index }),
    [heights, tops, gap],
  );

  // Open at the saved page; keep the page in place when the width changes (rotation, window resize).
  useEffect(() => {
    const id = setTimeout(() => list.current?.scrollToOffset({ offset: tops[current.current] ?? 0, animated: false }), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageWidth]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      if (Math.abs(y - scrollY.current) > 40) onScrollStart(); // wheel and keyboard scrolling hide the menu too
      scrollY.current = y;
      const i = pageAt(tops, scrollY.current, e.nativeEvent.layoutMeasurement.height || height);
      if (i !== current.current) {
        current.current = i;
        onPage(i);
      }
    },
    [tops, height, onPage, onScrollStart],
  );

  useImperativeHandle(
    ref,
    () => ({
      go: (dir) => {
        const by = height * 0.85 * (dir === 'next' ? 1 : -1);
        list.current?.scrollToOffset({ offset: Math.max(0, scrollY.current + by), animated: true });
      },
      toPage: (i) => list.current?.scrollToOffset({ offset: tops[i] ?? 0, animated: false }),
    }),
    [height, tops],
  );

  return (
    <FlatList
      ref={list}
      testID="vertical-reader"
      data={pages}
      keyExtractor={(p) => String(p.index)}
      getItemLayout={getItemLayout}
      initialScrollIndex={start > 0 && start < pages.length ? start : undefined}
      initialNumToRender={3}
      maxToRenderPerBatch={4}
      windowSize={7}
      onScroll={onScroll}
      onScrollBeginDrag={onScrollStart}
      scrollEventThrottle={32}
      ListFooterComponent={footer}
      renderItem={({ item, index }) => (
        <Pressable
          testID={`page-${index}`}
          onPress={(e) => onTap(tapToTurn ? tapZone(e.nativeEvent.pageX - (width - pageWidth) / 2, pageWidth) : 'menu')}
          style={{ width: pageWidth, height: heights[index], marginBottom: gap, alignSelf: 'center' }}>
          <Image
            source={source(item)}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            recyclingKey={String(item.index)}
            cachePolicy="disk"
            transition={0}
            onLoad={(e) => {
              if (!item.width || !item.height) {
                const { width: w, height: h } = e.source;
                if (w && h) setLoadedSizes((s) => (s[index] ? s : { ...s, [index]: { w, h } }));
              }
            }}
            accessibilityLabel={`Page ${index + 1}`}
          />
        </Pressable>
      )}
      style={{ flex: 1 }}
      contentContainerStyle={{ minHeight: height }}
    />
  );
});
