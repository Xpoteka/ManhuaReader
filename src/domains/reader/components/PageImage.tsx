/**
 * One page (or vertical slice) picture in the readers (1.27.0 + resilient-reading-paper).
 *
 * - Memoized strictly so iOS never re-decodes an unchanged page/slice texture.
 * - Renders inline 25-byte ThumbHash placeholders natively via `expo-image` with zero extra RTT.
 * - Reports transport errors into `meter.error` so the ABR controller reacts immediately to dead zones.
 * - Supports optional low-luminance OLED `darkPaper` night mode.
 */
import { Image } from 'expo-image';
import { memo, useEffect, useMemo } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { meter } from '@/shared/lib/connection';
import { t } from '@/shared/i18n/i18n';
import type { PageSource } from '../services/pageSource';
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
  testID?: string;
  /** The picture's own size once loaded, when the server didn't know it (stable callback). */
  onSize?: (key: string, w: number, h: number) => void;
  /** Called once the picture has finished loading (stable callback). */
  onLoaded?: (key: string) => void;
};

export const PageImage = memo(function PageImage({ itemKey, page, src, thumbhash, darkPaper, width, height, testID, onSize, onLoaded }: Props) {
  useEffect(() => () => meter.cancel(itemKey), [itemKey]);

  // a picture fetched before the chapter was opened is there at once: nothing stands in for it (1.46.0)
  const placeholder = useMemo(() => (thumbhash && !isWarm(src.uri) ? { thumbhash } : undefined), [thumbhash, src.uri]);
  const baseStyle = width !== undefined && height !== undefined ? { width, height, alignSelf: 'center' as const } : StyleSheet.absoluteFill;
  const nightStyle = darkPaper
    ? Platform.OS === 'web'
      ? ({ filter: 'brightness(0.78) contrast(1.06)' } as Record<string, unknown>)
      : { opacity: 0.78 }
    : undefined;

  return (
    <Image
      testID={testID}
      source={src}
      placeholder={placeholder}
      placeholderContentFit="contain"
      style={nightStyle ? [baseStyle, nightStyle as never] : baseStyle}
      contentFit="contain"
      recyclingKey={itemKey}
      cachePolicy="disk"
      decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
      transition={0}
      onLoadStart={() => meter.start(itemKey)}
      onProgress={(e) => meter.progress(itemKey, e.total)}
      onLoad={(e) => {
        meter.end(itemKey, e.cacheType);
        shown('page');
        onLoaded?.(itemKey);
        if (onSize && e.source.width && e.source.height) onSize(itemKey, e.source.width, e.source.height);
      }}
      onError={() => meter.error(itemKey)}
      accessibilityLabel={t('Page {n}', { n: page + 1 })}
    />
  );
});
