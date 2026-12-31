// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StripItem } from '../model/layout';
import type { PageSource } from '../services/pageSource';
import { DOUBLE_TAP_MS } from '../hooks/useDoubleTap';
import * as zoomModel from '../model/zoom';
import { VerticalReader } from './VerticalReader';

type PressHandler = (e: { nativeEvent: { pageX: number; pageY: number } }) => void;

type CapturedPageImage = {
  itemKey: string;
  src: PageSource;
  onLoaded?: (key: string) => void;
};

const { mockPlatform, sharedValues, pageImages, cellPresses, scrollToOffset } = vi.hoisted(() => ({
  mockPlatform: { OS: 'android' as 'android' | 'ios' | 'web' },
  sharedValues: [] as { value: unknown; get: () => unknown; set: (v: unknown) => void }[],
  pageImages: new Map<string, CapturedPageImage>(),
  cellPresses: new Map<string, PressHandler>(),
  scrollToOffset: vi.fn(),
}));

vi.mock('react-native', () => {
  const View = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const Pressable = ({ children, onPress }: { children?: React.ReactNode; onPress?: PressHandler }) => {
    // Capture press handler keyed by child PageImage's itemKey when present, else by render order
    const child = children ? (React.Children.only(children) as React.ReactElement<{ itemKey?: string }> | null) : null;
    if (onPress) cellPresses.set(child?.props?.itemKey ?? `empty:${cellPresses.size}`, onPress);
    return React.createElement('div', null, children);
  };
  const FlatList = React.forwardRef(function FlatList(
    {
      data,
      renderItem,
      keyExtractor,
    }: {
      data: StripItem[];
      renderItem: (info: { item: StripItem; index: number }) => React.ReactElement | null;
      keyExtractor: (item: StripItem) => string;
    },
    ref: React.ForwardedRef<{ scrollToOffset: typeof scrollToOffset }>,
  ) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset }), []);
    return React.createElement(
      'div',
      null,
      data.map((item, index) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))),
    );
  });
  return {
    Platform: mockPlatform,
    View,
    Pressable,
    FlatList,
  };
});

vi.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const g: Record<string, unknown> = {};
    for (const m of ['onStart', 'onUpdate', 'onEnd', 'maxPointers', 'activeOffsetX', 'failOffsetY', 'onTouchesDown']) {
      g[m] = () => g;
    }
    return g;
  };
  return {
    Gesture: { Pinch: chain, Pan: chain, Race: (...args: unknown[]) => args },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  },
  scrollTo: vi.fn(),
  useAnimatedRef: () => vi.fn(),
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useSharedValue: <T,>(init: T) => {
    const ref = React.useRef<{ value: T; get: () => T; set: (v: T) => void } | null>(null);
    if (!ref.current) {
      const box = {
        value: init,
        get: () => box.value,
        set: (v: T) => {
          box.value = v;
        },
      };
      ref.current = box;
      sharedValues.push(box as { value: unknown; get: () => unknown; set: (v: unknown) => void });
    }
    return ref.current;
  },
}));

vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

vi.mock('@/shared/i18n/stamp', () => ({
  useLanguageStamp: () => 0,
}));

vi.mock('./PageImage', () => ({
  PageImage: (props: CapturedPageImage) => {
    pageImages.set(props.itemKey, props);
    return React.createElement('div', { 'data-item-key': props.itemKey });
  },
}));

const makePage = (seg: number, page: number): StripItem & { kind: 'page' } => ({
  kind: 'page',
  key: `${seg}:${page}`,
  seg,
  page,
  data: { index: page, url: `/p/${seg}/${page}`, width: 800, height: 1200 },
});

const tapEvent = (x = 180, y = 300) => ({ nativeEvent: { pageX: x, pageY: y } });

/** The zoom shared value is the first shared value allocated in VerticalReader. */
const currentZoom = () => sharedValues[0].get() as { scale: number; x: number };

const pressCell = (key: string, x = 180, y = 300) => {
  const fn = cellPresses.get(key);
  if (!fn) throw new Error(`Missing press handler for cell ${key}`);
  act(() => fn(tapEvent(x, y)));
};

beforeEach(() => {
  vi.useFakeTimers();
  mockPlatform.OS = 'android';
  sharedValues.length = 0;
  pageImages.clear();
  cellPresses.clear();
  scrollToOffset.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderReader(overrides: Partial<React.ComponentProps<typeof VerticalReader>> = {}) {
  const items: StripItem[] = [makePage(0, 0), makePage(0, 1)];
  const sources = new Map<string, PageSource>([
    ['0:0', { uri: 'http://nas/p/0/0' }],
    ['0:1', { uri: 'http://nas/p/0/1' }],
  ]);
  const onTap = vi.fn();
  const onPageLoaded = vi.fn();
  const zoomSpy = vi.spyOn(zoomModel, 'zoomStrip');

  const props: React.ComponentProps<typeof VerticalReader> = {
    items,
    source: (it) => sources.get(it.key) ?? { uri: `http://nas${it.data.url}` },
    width: 400,
    height: 800,
    maxWidth: 400,
    gap: 0,
    start: { index: 0, offset: 0 },
    endHeight: () => 200,
    renderEnd: () => React.createElement('div'),
    onPlace: vi.fn(),
    onTap,
    onScrollStart: vi.fn(),
    onPageLoaded,
    ...overrides,
  };
  const view = render(<VerticalReader {...props} />);
  return { view, props, onTap, onPageLoaded, zoomSpy };
}

describe('VerticalReader double-tap zoom guard', () => {
  it('does not zoom an unloaded page on Android double-tap and toggles chrome immediately', () => {
    const { onTap, zoomSpy } = renderReader();

    // Single tap on an unloaded page toggles chrome right away (no 240 ms delay)
    pressCell('0:0');
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(zoomSpy).not.toHaveBeenCalled();
    expect(currentZoom().scale).toBe(1);

    // Rapid second tap (double-tap) on the same unloaded page still does NOT zoom to 2.2x
    act(() => void vi.advanceTimersByTime(80));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).not.toHaveBeenCalled();
    expect(currentZoom().scale).toBe(1);
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it('zooms in to TAP_ZOOM and back out to 1x when double-tapping a loaded page on Android', () => {
    const { onTap, onPageLoaded, zoomSpy } = renderReader();

    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    expect(onPageLoaded).toHaveBeenCalledWith('0:0');

    // Double-tap zooms in to 2.2x
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(80));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);
    expect(onTap).not.toHaveBeenCalled();

    // Double-tap again zooms back out to 1x
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(80));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).toHaveBeenCalledTimes(2);
    expect(currentZoom().scale).toBe(1);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('still allows double-tapping an unloaded page to zoom back out when already zoomed in', () => {
    const { zoomSpy } = renderReader();

    // Load page 0 and zoom in
    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(60));
    pressCell('0:0');
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);

    // Page 1 has not loaded, yet double-tapping it while zoomed in returns scale to 1
    pressCell('0:1');
    act(() => void vi.advanceTimersByTime(60));
    pressCell('0:1');
    expect(zoomSpy).toHaveBeenCalledTimes(2);
    expect(currentZoom().scale).toBe(1);
  });

  it('resets a page back to unloaded when its source URI changes', () => {
    const { view, props, onTap, zoomSpy } = renderReader();

    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));

    // Replace page 0 source with a new URI that has not loaded yet
    const nextSource = (it: StripItem & { kind: 'page' }): PageSource => ({
      uri: it.key === '0:0' ? 'http://nas/p/0/0?w=1600' : 'http://nas/p/0/1',
    });
    view.rerender(<VerticalReader {...props} source={nextSource} />);

    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(60));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).not.toHaveBeenCalled();
    expect(currentZoom().scale).toBe(1);
    expect(onTap).toHaveBeenCalledTimes(2);

    // Once the new URI finishes loading, double-tap zooms again
    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    pressCell('0:0');
    act(() => void vi.advanceTimersByTime(60));
    pressCell('0:0');
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);
  });

  it('does not zoom a page whose pictures are currently unmounted (src === null)', () => {
    const items: StripItem[] = [makePage(0, 0), makePage(2, 0)];
    const { onTap, zoomSpy } = renderReader({ items });

    // Segment 2 is outside holdsPictures(2, 0) so src is null and no PageImage mounts
    expect(pageImages.has('2:0')).toBe(false);
    pressCell('empty:1');
    act(() => void vi.advanceTimersByTime(60));
    pressCell('empty:1');
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).not.toHaveBeenCalled();
    expect(currentZoom().scale).toBe(1);
    expect(onTap).toHaveBeenCalledTimes(2);
  });
});
