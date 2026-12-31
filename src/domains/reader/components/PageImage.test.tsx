// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { Image, type ImageLoadEventData, type ImageProps } from 'expo-image';
import { type LayoutChangeEvent, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STALL_MS } from '../model/pictureRetry';
import { fetchAhead, forgetLoads, isShowing } from '../services/pictureLoads';
import { PageImage } from './PageImage';
import { resetConnection } from '@/shared/lib/connection';

let latestProps: ImageProps | null = null;
const renderedSources: unknown[] = [];

vi.mock('@/shared/ui/atoms/icon', () => ({ Icon: () => null }));
vi.mock('@/shared/ui/atoms/text', () => ({ Text: ({ children }: { children?: unknown }) => children ?? null }));

vi.mock('expo-image', () => {
  const MockImage = Object.assign(
    (props: ImageProps) => {
      latestProps = props;
      renderedSources.push(props.source);
      return null;
    },
    {
      prefetch: vi.fn(async () => true),
      clearDiskCache: vi.fn(async () => true),
      clearMemoryCache: vi.fn(async () => true),
      getCachePathAsync: vi.fn(async () => null),
      configureCache: vi.fn(),
    },
  );
  return { Image: MockImage };
});

const URI = 'http://s/api/chapters/1/pages/0?slice=1&w=1080';
const layoutEvent = (width: number, height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } }) as LayoutChangeEvent;
const loadEvent = (width: number, height: number): ImageLoadEventData => ({
  cacheType: 'disk',
  source: { url: URI, width, height, mediaType: 'image/webp' },
});
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  resetConnection();
  forgetLoads();
  latestProps = null;
  renderedSources.length = 0;
  Platform.OS = 'android';
});
afterEach(() => {
  vi.useRealTimers();
  Platform.OS = 'ios';
});

describe('PageImage', () => {
  it('always passes a real source on Android even while a prefetch is in flight', () => {
    vi.mocked(Image.prefetch).mockImplementationOnce(() => new Promise(() => {}));
    void fetchAhead({ uri: URI });

    render(<PageImage itemKey="1:0:s1" page={0} src={{ uri: URI }} width={390} height={780} isSlice />);
    expect(renderedSources).toEqual([{ uri: URI }]);
    expect(latestProps?.source).toEqual({ uri: URI });
    expect(isShowing(URI)).toBe(false);
  });

  it('retries HTTP errors on Android without X-MR-Try, and attaches X-MR-Try only after a stall', async () => {
    render(<PageImage itemKey="1:0" page={0} src={{ uri: URI, headers: { Authorization: 'Bearer t' } }} width={390} height={780} />);
    act(() => latestProps?.onLayout?.(layoutEvent(390, 780)));
    expect(isShowing(URI)).toBe(true);

    // Ordinary HTTP error (e.g. 503): retry keeps clean headers for Glide deduplication
    act(() => latestProps?.onError?.({ error: '503' }));
    await pass(1_000);
    expect(latestProps?.source).toEqual({ uri: URI, headers: { Authorization: 'Bearer t' } });

    // Silent stall timeout: retry adds X-MR-Try to escape wedged Glide/OkHttp request
    await pass(STALL_MS + 3_000);
    expect(latestProps?.source).toEqual({ uri: URI, headers: { Authorization: 'Bearer t', 'X-MR-Try': '1' } });
  });

  it('rejects a whole tall page loaded into a slice box and immediately retries uncached', () => {
    const onLoaded = vi.fn();
    render(<PageImage itemKey="1:0:s1" page={0} src={{ uri: URI }} width={390} height={780} isSlice onLoaded={onLoaded} />);
    act(() => latestProps?.onLayout?.(layoutEvent(390, 780)));

    // Poisoned cache returns a whole 800x15000 page into a 390x780 slice box
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));
    expect(onLoaded).not.toHaveBeenCalled();
    expect(latestProps?.cachePolicy).toBe('none');
    expect(latestProps?.source).toEqual({
      uri: `${URI}&_r=1`,
      cacheKey: undefined,
      headers: { 'X-MR-Try': '1' },
    });

    // Fresh retry returns the real slice (800x1600): accepted and completes
    act(() => latestProps?.onLoad?.(loadEvent(800, 1600)));
    expect(onLoaded).toHaveBeenCalledWith('1:0:s1');
    expect(isShowing(URI)).toBe(false);
  });

  it('hides the poisoned image and shows Tap to retry when a slice keeps returning a bad ratio', async () => {
    const onLoaded = vi.fn();
    const { queryByTestId } = render(<PageImage itemKey="1:0:s1" page={0} src={{ uri: URI }} width={390} height={780} isSlice onLoaded={onLoaded} />);
    act(() => latestProps?.onLayout?.(layoutEvent(390, 780)));

    // Initial cached attempt -> immediate fresh retry
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));
    // Fresh retry 1 -> 3s wait
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));
    await pass(3_000);
    // Fresh retry 2 -> 8s wait
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));
    await pass(8_000);
    // Fresh retry 3 -> gaveUp
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));

    expect(onLoaded).not.toHaveBeenCalled();
    expect(queryByTestId('retry-1:0:s1')).not.toBeNull();
  });

  it('accepts tall images without aspect-ratio rejection when isSlice is not set', () => {
    const onLoaded = vi.fn();
    const onSize = vi.fn();
    render(<PageImage itemKey="1:0" page={0} src={{ uri: URI }} width={390} height={585} onLoaded={onLoaded} onSize={onSize} />);
    act(() => latestProps?.onLoad?.(loadEvent(800, 15_000)));
    expect(onLoaded).toHaveBeenCalledWith('1:0');
    expect(onSize).toHaveBeenCalledWith('1:0', 800, 15_000);
  });
});
