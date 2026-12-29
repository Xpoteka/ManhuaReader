/**
 * The reader's chrome: the top bar (series and chapter, close), the bottom bar (page number, a progress
 * bar to drag, chapters, mode and direction) and, while they are hidden, the small page number. It listens to the page
 * being read itself (readingPlace.ts), so a page turn draws only the chrome again, not the strip of pages.
 */
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';

import type { ChapterDetail } from '../model/types';
import type { ReadingPlaceStore } from '../hooks/readingPlace';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { Scrubber } from '@/shared/ui/molecules/Scrubber';
import { readerColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** Text in the bars' fixed-height buttons grows with the system text size only this far, so it is not cut off. */
const CHROME_FONT_SCALE = 1.4;

/** The reader is black in both themes: its chrome uses the reader tokens. */
function ChromeButton({
  icon,
  label,
  onPress,
  disabled,
  testID,
  text,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  text?: string;
}) {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      className={cn(
        'h-10 flex-row items-center justify-center gap-1.5 rounded-md',
        text ? 'px-3' : 'w-10',
        disabled ? 'opacity-40' : 'active:bg-white/10',
        Platform.select({ web: cn(!disabled && 'hover:bg-white/10') }),
      )}>
      <Icon name={icon} size={20} className="text-reader-foreground" />
      {text ? (
        <Text maxFontSizeMultiplier={CHROME_FONT_SCALE} className="font-strong text-[13px] leading-[18px] text-reader-foreground">
          {text}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** The page being read, as the chrome shows it: kept in step with the store. */
function useReadingPlace(store: ReadingPlaceStore) {
  const [place, setPlace] = useState(store.get);
  useEffect(() => {
    // the place may have moved between the first draw and now (the strip reports it as it lays out)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlace(store.get());
    return store.subscribe(setPlace);
  }, [store]);
  return place;
}

export function ReaderChrome({
  place,
  segs,
  shown,
  mode,
  direction,
  wide,
  insets,
  onClose,
  onOpenChapter,
  onToggleMode,
  onToggleDirection,
  onSeek,
  onBarHeight,
}: {
  place: ReadingPlaceStore;
  segs: readonly { chapter: ChapterDetail; offline: boolean }[];
  /** The bars are shown (else only the small page number). */
  shown: boolean;
  mode: 'vertical' | 'paged';
  direction: 'ltr' | 'rtl';
  /** Room for words beside the mode and direction icons. */
  wide: boolean;
  insets: EdgeInsets;
  onClose: () => void;
  onOpenChapter: (chapterId: number) => void;
  onToggleMode: () => void;
  onToggleDirection: () => void;
  /** The bar was dragged to another page of a chapter open in the strip. */
  onSeek: (seg: number, page: number) => void;
  onBarHeight: (height: number) => void;
}) {
  useLanguageStamp(); // its texts follow the language
  const cur = useReadingPlace(place);
  const seg = segs[cur.seg] ?? segs[0];
  if (!seg) return null;
  const chapter = seg.chapter;
  const n = chapter.pages.length;
  const page = Math.min(cur.page, Math.max(0, n - 1));

  if (!shown) {
    return (
      <View
        pointerEvents="none"
        className="absolute rounded-full bg-black/60 px-2.5 py-0.5"
        style={{ bottom: 8 + insets.bottom, [direction === 'rtl' && mode === 'paged' ? 'left' : 'right']: 12 }}>
        <Text variant="nombre" className="text-reader-foreground" testID="page-indicator-small">
          {page + 1} / {n}
        </Text>
      </View>
    );
  }
  const bar = (
    <View className="min-w-0 flex-1 px-2">
      <Text variant="caption-strong" className="-mb-2 text-center text-reader-foreground" testID="page-indicator">
        {page + 1} / {n}
      </Text>
      <Scrubber
        testID="page-scrubber"
        label={t('Page')}
        index={page}
        count={n}
        rtl={direction === 'rtl' && mode === 'paged'}
        say={(i) => `${i + 1} / ${n}`}
        toneColor={readerColors.muted}
        labelClass="bg-reader-foreground"
        labelTextClass="text-black"
        onSeek={(to) => onSeek(cur.seg, to)}
      />
    </View>
  );
  return (
    <>
      <View
        className="absolute left-0 right-0 top-0 flex-row items-center gap-2 border-b-hairline border-white/10 bg-reader-chrome px-2 pb-2"
        style={{ paddingTop: insets.top + 8 }}>
        <ChromeButton icon="back" label={t('Close the reader')} onPress={onClose} testID="reader-close" />
        <Pressable className="min-w-0 flex-1" onPress={onClose}>
          <Text numberOfLines={1} className="font-strong text-[15px] leading-5 text-reader-foreground">
            {chapter.series_title}
          </Text>
          <Text numberOfLines={1} variant="caption" className="text-reader-muted">
            {chapter.title && chapter.title !== chapter.label ? `${chapter.label}, ${chapter.title}` : chapter.label}
            {seg.offline ? t(', on this device') : ''}
          </Text>
        </Pressable>
      </View>
      <View
        onLayout={(e) => onBarHeight(Math.round(e.nativeEvent.layout.height))}
        className="absolute bottom-0 left-0 right-0 border-t-hairline border-white/10 bg-reader-chrome px-2 pt-2"
        style={{ paddingBottom: insets.bottom + 8 }}>
        {/* on a phone the bar has a line of its own: long enough to find a page on */}
        {wide ? null : <View className="flex-row">{bar}</View>}
        <View className="flex-row items-center gap-1">
          <ChromeButton
            icon="skip-back"
            label={t('Previous chapter')}
            disabled={!chapter.prev}
            onPress={() => chapter.prev && onOpenChapter(chapter.prev.id)}
            testID="prev-chapter"
          />
          {wide ? bar : null}
          <ChromeButton
            icon="skip-forward"
            label={t('Next chapter')}
            disabled={!chapter.next}
            onPress={() => chapter.next && onOpenChapter(chapter.next.id)}
            testID="next-chapter-bar"
          />
          {wide ? <View className="mx-1 h-6 w-px bg-white/15" /> : <View className="flex-1" />}
          <ChromeButton
            testID="toggle-mode"
            icon={mode === 'vertical' ? 'rows' : 'pages'}
            label={mode === 'vertical' ? t('Vertical, switch to paged') : t('Paged, switch to vertical')}
            text={wide ? (mode === 'vertical' ? t('Vertical') : t('Paged')) : undefined}
            onPress={onToggleMode}
          />
          {mode === 'paged' ? (
            <ChromeButton
              testID="toggle-direction"
              icon="swap"
              label={direction === 'ltr' ? t('Left to right, change direction') : t('Right to left, change direction')}
              text={wide ? (direction === 'ltr' ? t('Left to right') : t('Right to left')) : undefined}
              onPress={onToggleDirection}
            />
          ) : null}
        </View>
      </View>
    </>
  );
}
