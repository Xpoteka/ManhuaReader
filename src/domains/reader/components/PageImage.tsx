/**
 * One page (or vertical slice) picture in the readers (1.27.0 + resilient-reading-paper).
 *
 * - Memoized strictly so iOS never re-decodes an unchanged page/slice texture.
 * - Renders inline 25-byte ThumbHash placeholders natively via `expo-image` with zero extra RTT.
 * - Reports transport errors into `meter.error` so the ABR controller reacts immediately to dead zones.
 * - A picture that fails or hangs is asked for again by itself, then with a tap (usePictureRetry, 1.52.0).
 * - Guards sliced pages against poisoned whole-page responses by checking loaded vs expected aspect ratio.
 * - Supports optional low-luminance OLED `darkPaper` night mode.
 */
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useMemo } from 'react';
import { type LayoutChangeEvent, Platform, Pressable, StyleSheet, View } from 'react-native';

import { meter } from '@/shared/lib/connection';
import { t } from '@/shared/i18n/i18n';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { usePictureRetry } from '../hooks/usePictureRetry';
import { isSliceRatioMismatch } from '../model/pictureRetry';
import { again, type PageSource } from '../services/pageSource';
import { isWarm } from '../services/warmChapter';
import { shown } from '@/shared/lib/timing';

type Props = {
  /** The strip item's key: also the view's recycling key. */
  itemKey: string;
  /** The page's number in its chapter, from 0 (for the label). */
  page: number;
  src: PageSource;
  /** Inline base64 ThumbHash placeholder from `/api/chapters/:id`. */
  thumbhash?: string;
  /** Low-luminance OLED night mode for bright white pages. */
  darkPaper?: boolean;
  /** Points; leave both out to fill the parent. */
  width?: number;
  height?: number;
  /** True when rendering a cropped slice of a tall page; enables aspect-ratio sanity checks on load. */
  isSlice?: boolean;
  testID?: string;
  /** The picture's own size once loaded, when the server didn't know it (stable callback). */
  onSize?: (key: string, w: number, h: number) => void;
  /** Called once the picture has finished loading (stable callback). */
  onLoaded?: (key: string) => void;
};

export const PageImage = memo(function PageImage({
  itemKey,
  page,
  src,
  thumbhash,
  darkPaper,
  width,
  height,
  isSlice,
  testID,
  onSize,
  onLoaded,
}: Props) {
  useEffect(() => () => meter.cancel(itemKey), [itemKey]);
  const onFailed = useCallback(() => meter.error(itemKey), [itemKey]);
  const { turn, stalls, fresh, poisoned, gaveUp, laidOut, heard, loaded, failed, rejected, tapped } = usePictureRetry(src.uri, onFailed);

  // a picture fetched before the chapter was opened is there at once: nothing stands in for it (1.46.0)
  const placeholder = useMemo(() => (thumbhash && !isWarm(src.uri) ? { thumbhash } : undefined), [thumbhash, src.uri]);
  const baseStyle = width !== undefined && height !== undefined ? { width, height, alignSelf: 'center' as const } : StyleSheet.absoluteFill;
  const nightStyle = darkPaper
    ? Platform.OS === 'web'
      ? ({ filter: 'brightness(0.78) contrast(1.06)' } as Record<string, unknown>)
      : { opacity: 0.78 }
    : undefined;

  const asked = useMemo(() => again(src, stalls, fresh), [src, stalls, fresh]);
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      laidOut(e.nativeEvent.layout.width, e.nativeEvent.layout.height);
    },
    [laidOut],
  );
  const image = poisoned ? (
    <View testID={testID} style={baseStyle} onLayout={onLayout} />
  ) : (
    <Image
      key={turn}
      testID={testID}
      source={asked}
      placeholder={placeholder}
      placeholderContentFit="contain"
      style={nightStyle ? [baseStyle, nightStyle as never] : baseStyle}
      contentFit="contain"
      recyclingKey={itemKey}
      cachePolicy={fresh > 0 ? 'none' : 'disk'}
      decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
      transition={0}
      onLayout={onLayout}
      onLoadStart={() => {
        meter.start(itemKey);
        heard();
      }}
      onProgress={(e) => {
        meter.progress(itemKey, e.total, e.loaded);
        heard();
      }}
      onLoad={(e) => {
        if (isSlice && isSliceRatioMismatch(width, height, e.source.width, e.source.height)) {
          rejected();
          return;
        }
        loaded();
        meter.end(itemKey, e.cacheType);
        shown('page');
        onLoaded?.(itemKey);
        if (onSize && e.source.width && e.source.height) onSize(itemKey, e.source.width, e.source.height);
      }}
      onError={failed}
      accessibilityLabel={t('Page {n}', { n: page + 1 })}
    />
  );
  if (!gaveUp) return image;
  return (
    <>
      {image}
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <Pressable
          testID={`retry-${itemKey}`}
          role="button"
          onPress={tapped}
          className="min-h-11 flex-row items-center gap-2 rounded-full bg-reader-chrome px-5 py-3 active:opacity-80">
          <Icon name="refresh" size={18} className="text-reader-foreground" />
          <Text variant="ui" className="text-reader-foreground">
            {t('Tap to retry')}
          </Text>
        </Pressable>
      </View>
    </>
  );
});
