/**
 * One page picture in the readers (1.27.0).
 *
 * On iPhones and iPads the picture view loads its picture again (from the phone's storage, unpacked anew)
 * every time anything about it is drawn again, even when nothing changed. The readers drew their pages
 * again when the next chapter came in, when a page was turned and when the strip grew, so a tall webtoon
 * page was unpacked many times over. Unpacked pages are big (a long strip as wide as an iPad mini is
 * 60 to 90 MB) and the system process that puts them on screen holds a copy of each: on 2026-12-12 an
 * iPad mini's screen process reached 3 GB after half an hour of reading and iOS restarted it (the black
 * screen with a spinner). This view is only drawn again when its picture, size or place really change.
 */
import { Image } from 'expo-image';
import { memo, useEffect } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { meter } from '@/shared/lib/connection';
import { t } from '@/shared/i18n/i18n';
import type { PageSource } from '../services/pageSource';

type Props = {
  /** The strip item's key: also the view's recycling key. */
  itemKey: string;
  /** The page's number in its chapter, from 0 (for the label). */
  page: number;
  src: PageSource;
  /** Points; leave both out to fill the parent. */
  width?: number;
  height?: number;
  testID?: string;
  /** The picture's own size once loaded, when the server didn't know it (stable callback). */
  onSize?: (key: string, w: number, h: number) => void;
  /** Called once the picture has finished loading (stable callback). */
  onLoaded?: (key: string) => void;
};

export const PageImage = memo(function PageImage({ itemKey, page, src, width, height, testID, onSize, onLoaded }: Props) {
  useEffect(() => () => meter.cancel(itemKey), [itemKey]);

  return (
    <Image
      testID={testID}
      source={src}
      style={width !== undefined && height !== undefined ? { width, height, alignSelf: 'center' } : StyleSheet.absoluteFill}
      contentFit="contain"
      recyclingKey={itemKey}
      cachePolicy="disk"
      decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
      transition={0}
      onLoadStart={() => meter.start(itemKey)}
      onProgress={(e) => meter.progress(itemKey, e.total)}
      onLoad={(e) => {
        meter.end(itemKey, e.cacheType);
        onLoaded?.(itemKey);
        if (onSize && e.source.width && e.source.height) onSize(itemKey, e.source.width, e.source.height);
      }}
      onError={() => meter.cancel(itemKey)}
      accessibilityLabel={t('Page {n}', { n: page + 1 })}
    />
  );
});
