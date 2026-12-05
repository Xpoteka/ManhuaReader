/**
 * Paged mode: one page per screen, swipe or tap the edges to turn. Right-to-left reverses the
 * order for Japanese manga. On iOS a page can be pinch-zoomed.
 */
import { Image } from 'expo-image';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { FlatList, NativeScrollEvent, NativeSyntheticEvent, Platform, Pressable, ScrollView, StyleSheet } from 'react-native';

import type { Page } from '@/lib/api';
import { tapZone, Zone } from '@/lib/layout';

import type { ReaderHandle } from './VerticalReader';

type Props = {
  pages: Page[];
  source: (p: Page) => { uri: string; cacheKey?: string };
  width: number;
  height: number;
  rtl: boolean;
  start: number;
  tapToTurn: boolean;
  onPage: (i: number) => void;
  onTap: (zone: Zone) => void;
  /** Turning past the last page (or before the first). */
  onEdge: (dir: 'prev' | 'next') => void;
  onScrollStart: () => void;
};

export const PagedReader = forwardRef<ReaderHandle, Props>(function PagedReader(
  { pages, source, width, height, rtl, start, tapToTurn, onPage, onTap, onEdge, onScrollStart },
  ref,
) {
  const list = useRef<FlatList<Page>>(null);
  const n = pages.length;
  const data = rtl ? [...pages].reverse() : pages;
  const toSlot = useCallback((i: number) => (rtl ? n - 1 - i : i), [rtl, n]);
  const current = useRef(start);

  const goTo = useCallback(
    (i: number, animated: boolean) => {
      if (n === 0) return;
      list.current?.scrollToOffset({ offset: toSlot(Math.min(Math.max(i, 0), n - 1)) * width, animated });
    },
    [n, toSlot, width],
  );

  // Open at the saved page, and stay on it when the size changes.
  useEffect(() => {
    const id = setTimeout(() => goTo(current.current, false), 0);
    return () => clearTimeout(id);
  }, [width, height, rtl, goTo]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const slot = Math.round(e.nativeEvent.contentOffset.x / width);
      const i = Math.min(Math.max(toSlot(slot), 0), n - 1);
      if (i !== current.current) {
        current.current = i;
        onPage(i);
      }
    },
    [width, toSlot, n, onPage],
  );

  const turn = useCallback(
    (dir: 'prev' | 'next') => {
      const i = current.current + (dir === 'next' ? 1 : -1);
      if (i < 0 || i >= n) onEdge(dir);
      else goTo(i, Platform.OS !== 'web');
    },
    [n, goTo, onEdge],
  );

  useImperativeHandle(ref, () => ({ go: turn, toPage: (i) => goTo(i, false) }), [turn, goTo]);

  return (
    <FlatList
      ref={list}
      testID="paged-reader"
      data={data}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      keyExtractor={(p) => String(p.index)}
      getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
      initialScrollIndex={toSlot(start) || undefined}
      initialNumToRender={2}
      windowSize={5}
      onScroll={onScroll}
      onScrollBeginDrag={onScrollStart}
      scrollEventThrottle={32}
      renderItem={({ item }) => (
        <ScrollView
          style={{ width, height }}
          contentContainerStyle={{ width, height }}
          maximumZoomScale={3}
          minimumZoomScale={1}
          centerContent
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          scrollEnabled={Platform.OS === 'ios'}>
          <Pressable
            testID={`page-${item.index}`}
            style={{ width, height }}
            onPress={(e) => {
              // pageX: the page fills the screen width, and locationX is relative to whatever child was hit on the web
              const zone = tapToTurn ? tapZone(e.nativeEvent.pageX, width, rtl) : 'menu';
              if (zone === 'menu') onTap(zone);
              else turn(zone);
            }}>
            <Image
              source={source(item)}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              cachePolicy="disk"
              recyclingKey={String(item.index)}
              transition={0}
              accessibilityLabel={`Page ${item.index + 1}`}
            />
          </Pressable>
        </ScrollView>
      )}
    />
  );
});
