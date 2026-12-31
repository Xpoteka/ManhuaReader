// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StripItem } from '../model/layout';
import type { PageSource } from '../services/pageSource';
import { DOUBLE_TAP_MS } from '../hooks/useDoubleTap';
import * as zoomModel from '../model/zoom';
import { PagedReader } from './PagedReader';

type PressHandler = (e: { nativeEvent: { pageX: number; pageY: number } }) => void;

type CapturedPageImage = {
  itemKey: string;
  src: PageSource;
  onLoaded?: (key: string) => void;
};

const { mockPlatform, sharedValues, pageImages, slotPresses } = vi.hoisted(() => ({
  mockPlatform: { OS: 'android' as 'android' | 'ios' | 'web' },
  sharedValues: [] as { value: unknown; get: () => unknown; set: (v: unknown) => void }[],
  pageImages: new Map<string, CapturedPageImage>(),
  slotPresses: new Map<string, PressHandler>(),
}));

vi.mock('react-native', () => {
  const View = React.forwardRef(function View({ children }: { children?: React.ReactNode }, _ref) {
    return React.createElement('div', null, children);
  });
  const ScrollView = React.forwardRef(function ScrollView({ children }: { children?: React.ReactNode }, ref) {
    React.useImperativeHandle(ref, () => ({ scrollTo: vi.fn() }), []);
    return React.createElement('div', null, children);
  });
  const Pressable = ({ testID, children, onPress }: { testID?: string; children?: React.ReactNode; onPress?: PressHandler }) => {
    if (onPress && testID) slotPresses.set(testID, onPress);
    return React.createElement('div', { 'data-testid': testID }, children);
  };
  return {
    Platform: mockPlatform,
    View,
    ScrollView,
    Pressable,
    PanResponder: { create: () => ({ panHandlers: {} }) },
  };
});

vi.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const g: Record<string, unknown> = {};
    for (const m of ['onStart', 'onUpdate', 'onEnd', 'maxPointers', 'activeOffsetX', 'failOffsetY', 'onTouchesDown', 'enabled', 'minDistance']) {
      g[m] = () => g;
    }
    return g;
  };
  return {
    Gesture: {
      Pinch: chain,
      Pan: chain,
      Race: (...args: unknown[]) => args,
      Simultaneous: (...args: unknown[]) => args,
    },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  },
  Easing: {
    out: (fn: unknown) => fn,
    cubic: (t: number) => t,
  },
  useReducedMotion: () => false,
  useAnimatedStyle: (fn: () => unknown) => fn(),
  withSpring: <T,>(v: T) => v,
  withTiming: <T,>(v: T, _cfg?: unknown, cb?: (done: boolean) => void) => {
    cb?.(true);
    return v;
  },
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

const makePage = (seg: number, page: number, width = 800, height = 1200): StripItem & { kind: 'page' } => ({
  kind: 'page',
  key: `${seg}:${page}`,
  seg,
  page,
  data: { index: page, url: `/p/${seg}/${page}`, width, height },
});

const tapEvent = (x = 200, y = 400) => ({ nativeEvent: { pageX: x, pageY: y } });

/** In PagedReader, sharedValues[2] is `zoomed` and sharedValues[3] is `zoom`. */
const isZoomed = () => sharedValues[2].get() as boolean;
const currentZoom = () => sharedValues[3].get() as zoomModel.Zoom;

const pressSlot = (testID: string, x = 200, y = 400) => {
  const fn = slotPresses.get(testID);
  if (!fn) throw new Error(`Missing press handler for slot ${testID}`);
  act(() => fn(tapEvent(x, y)));
};

beforeEach(() => {
  vi.useFakeTimers();
  mockPlatform.OS = 'android';
  sharedValues.length = 0;
  pageImages.clear();
  slotPresses.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderReader(overrides: Partial<React.ComponentProps<typeof PagedReader>> = {}) {
  const items: StripItem[] = [makePage(0, 0), makePage(0, 1)];
  const sources = new Map<string, PageSource>([
    ['0:0', { uri: 'http://nas/p/0/0' }],
    ['0:1', { uri: 'http://nas/p/0/1' }],
  ]);
  const onTap = vi.fn();
  const onPlace = vi.fn();
  const onPageLoaded = vi.fn();
  const zoomSpy = vi.spyOn(zoomModel, 'zoomAround');

  const props: React.ComponentProps<typeof PagedReader> = {
    items,
    source: (it) => sources.get(it.key) ?? { uri: `http://nas${it.data.url}` },
    width: 400,
    height: 800,
    maxWidth: 400,
    rtl: false,
    start: { index: 0, offset: 0 },
    tapToTurn: true,
    renderEnd: () => React.createElement('div'),
    onPlace,
    onTap,
    onEdge: vi.fn(),
    onScrollStart: vi.fn(),
    onPageLoaded,
    ...overrides,
  };
  const view = render(<PagedReader {...props} />);
  return { view, props, onTap, onPlace, onPageLoaded, zoomSpy };
}

describe('PagedReader double-tap zoom guard', () => {
  it('does not zoom an unloaded page on Android double-tap and runs onSingle immediately', () => {
    const { onTap, zoomSpy } = renderReader();

    // Single center tap on an unloaded page toggles chrome right away (no 240 ms delay)
    pressSlot('page-0', 200, 400);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(zoomSpy).not.toHaveBeenCalled();
    expect(isZoomed()).toBe(false);
    expect(currentZoom().scale).toBe(1);

    // Rapid second tap (double-tap) on the same unloaded page still does NOT zoom
    act(() => void vi.advanceTimersByTime(80));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).not.toHaveBeenCalled();
    expect(isZoomed()).toBe(false);
    expect(currentZoom().scale).toBe(1);
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it('turns pages immediately on edge taps while unloaded without zooming', () => {
    const { onPlace, zoomSpy } = renderReader();

    // Tap right edge of unloaded page 0 -> turns to page 1 right away
    pressSlot('page-0', 360, 400);
    expect(onPlace).toHaveBeenLastCalledWith({ index: 1, offset: 0, reading: 1, seen: 1 });
    expect(zoomSpy).not.toHaveBeenCalled();
    expect(isZoomed()).toBe(false);
  });

  it('zooms in to TAP_ZOOM and back out to 1x when double-tapping a loaded page on Android', () => {
    const { onTap, onPageLoaded, zoomSpy } = renderReader();

    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    expect(onPageLoaded).toHaveBeenCalledWith('0:0');

    // Double-tap center zooms in to 2.2x
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(80));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(isZoomed()).toBe(true);
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);
    expect(onTap).not.toHaveBeenCalled();

    // Double-tap again zooms back out to 1x
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(80));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(isZoomed()).toBe(false);
    expect(currentZoom().scale).toBe(1);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('resets a page back to unloaded when its source URI changes, and still allows zooming out if already zoomed', () => {
    const { view, props, onTap, zoomSpy } = renderReader();

    // Load page 0 and zoom in
    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-0', 200, 400);
    expect(isZoomed()).toBe(true);
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);

    // Replace page 0 source with a new URI that has not loaded yet
    const nextSource = (it: StripItem & { kind: 'page' }): PageSource => ({
      uri: it.key === '0:0' ? 'http://nas/p/0/0?w=1600' : 'http://nas/p/0/1',
    });
    view.rerender(<PagedReader {...props} source={nextSource} />);

    // Already zoomed: double-tap still zooms back out to 1x
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-0', 200, 400);
    expect(isZoomed()).toBe(false);
    expect(currentZoom().scale).toBe(1);

    // Now at 1x with the new unloaded URI: double-tap must NOT zoom back in
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).toHaveBeenCalledTimes(1); // only the original zoom-in
    expect(isZoomed()).toBe(false);
    expect(currentZoom().scale).toBe(1);
    expect(onTap).toHaveBeenCalledTimes(2);

    // Once the new URI finishes loading, double-tap zooms again
    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-0', 200, 400);
    expect(isZoomed()).toBe(true);
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);
  });

  it('allows zooming a preloaded next page immediately after turning to it', () => {
    const { zoomSpy } = renderReader();

    // Adjacent page 1 finishes loading while still viewing page 0
    act(() => pageImages.get('0:1')!.onLoaded?.('0:1'));

    // Turn to page 1 via right edge tap
    pressSlot('page-0', 360, 400);

    // Double-tap center of page 1 zooms immediately
    pressSlot('page-1', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-1', 200, 400);

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(isZoomed()).toBe(true);
    expect(currentZoom().scale).toBe(zoomModel.TAP_ZOOM);
  });

  it('never zooms a tall page on double-tap even after it finishes loading', () => {
    const items: StripItem[] = [makePage(0, 0, 800, 4000)];
    const { onTap, zoomSpy } = renderReader({ items });

    act(() => pageImages.get('0:0')!.onLoaded?.('0:0'));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(60));
    pressSlot('page-0', 200, 400);
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_MS));

    expect(zoomSpy).not.toHaveBeenCalled();
    expect(isZoomed()).toBe(false);
    expect(onTap).toHaveBeenCalledTimes(2);
  });
});
