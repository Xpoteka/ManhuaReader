/** One chapter in a series' list: read or not, the place in it, its date, whether it is on this device, and its menu. */
import { router } from 'expo-router';
import { memo } from 'react';
import { Platform, Pressable, View } from 'react-native';

import type { ChapterItem } from '../model/types';
import { chapterDisplay } from '../model/metadata';
import { IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { UnreadDot } from '@/shared/ui/atoms/stamp';
import { Text } from '@/shared/ui/atoms/text';
import { DotRow } from '@/shared/ui/atoms/tone';
import { shortDate } from '@/shared/lib/dates';
import { useWarmChapter } from '@/domains/reader/hooks/useWarmChapter';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';

/** "page 9 of 24" for a chapter being read, or null. */
function placeText(ch: ChapterItem): string | null {
  const p = ch.progress;
  if (!p || p.completed || (p.page === 0 && !p.pages)) return null;
  const pages = p.pages ?? ch.pages;
  return pages ? t('page {n} of {pages}', { n: p.page + 1, pages }) : t('page {n}', { n: p.page + 1 });
}

/** Memoised chapter row so toggling top-bar chrome or unrelated screen state doesn't redraw 50+ chapter rows. */
export const ChapterRow = memo(function ChapterRow({
  ch,
  dl,
  wide,
  pad,
  toneColor,
  away = false,
  found = false,
  onAway,
  onMenu,
}: {
  ch: ChapterItem;
  dl: 'none' | 'queued' | 'downloading' | 'done';
  wide: boolean;
  pad: number;
  toneColor: string;
  /** No connection, and not saved on this device: it cannot open now (1.47.0). */
  away?: boolean;
  /** Just jumped to: it stands out for a moment (1.49.0). */
  found?: boolean;
  onAway?: () => void;
  onMenu: (ch: ChapterItem) => void;
}) {
  const read = !!ch.progress?.completed;
  const warm = useWarmChapter();
  const place = placeText(ch);
  const isCurrent = !!place;
  const date = shortDate(ch.published_at);
  const named = !!ch.title && ch.title !== ch.label; // phones put the name on its own line
  return (
    <View style={{ paddingHorizontal: pad }}>
      <View
        className={cn(
          'min-h-[60px] flex-row items-center gap-3 py-2.5 pl-2 pr-1',
          found ? 'rounded-md bg-accent' : isCurrent ? 'rounded-md bg-seal-wash' : 'border-b-hairline border-border',
        )}>
        <Pressable
          testID={`chapter-${ch.id}`}
          role="link"
          accessibilityLabel={
            away ? t('{chapter}, not saved on this device', { chapter: chapterDisplay(ch) }) : read ? t('{chapter}, read', { chapter: chapterDisplay(ch) }) : chapterDisplay(ch)
          }
          aria-disabled={away}
          onPressIn={() => (away ? undefined : warm(ch.id))}
          onPress={() => (away ? onAway?.() : router.push(`/read/${ch.id}`))}
          onLongPress={() => onMenu(ch)}
          className={cn('min-w-0 flex-1 flex-row items-center gap-3', away && 'opacity-40', Platform.select({ web: 'cursor-pointer' }))}>
          <View className="w-3.5 items-center">{read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}</View>
          <View className="min-w-0 shrink gap-0.5">
            <Text numberOfLines={1} variant={read ? 'ui' : 'ui-strong'} className={read ? 'text-muted-foreground' : ''}>
              {ch.label}
              {wide && named ? (
                <Text variant="ui" className="text-muted-foreground">
                  {' '}
                  {ch.title}
                </Text>
              ) : null}
            </Text>
            {!wide && named ? (
              <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                {ch.title}
              </Text>
            ) : null}
            {place ? (
              <Text variant="caption-strong" className="text-seal-ink">
                {place}
              </Text>
            ) : null}
          </View>
          <View className="relative h-1.5 min-w-4 flex-1">
            <DotRow color={toneColor} />
          </View>
          {date ? (
            <Text variant="caption" className="text-muted-foreground">
              {date}
            </Text>
          ) : null}
        </Pressable>
        {dl === 'done' ? <Icon name="downloaded" size={16} className="text-success" /> : null}
        {dl === 'downloading' ? <Loader className="bg-muted-foreground" label={t('Saving')} /> : null}
        {dl === 'queued' ? <View className="h-1.5 w-1.5 rounded-full bg-muted-foreground" accessibilityLabel={t('Waiting to save')} /> : null}
        <IconButton
          icon="more"
          size="sm"
          className="h-9 w-9 px-0"
          label={t('Actions for {label}', { label: ch.label })}
          onPress={() => onMenu(ch)}
          testID={`chapter-menu-${ch.id}`}
        />
      </View>
    </View>
  );
});
