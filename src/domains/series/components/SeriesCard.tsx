/** The ways a series shows up in lists: SeriesTile, ContinueCard, Bookmark, UpdateRow, and a sideways Strip. */
import { Link } from 'expo-router';
import { memo, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';

import type { SeriesCard as Card } from '../model/types';
import type { Update } from '@/domains/calendar/model/types';
import { dayLabel } from '@/shared/lib/dates';
import { cardSubtitle, readFraction } from '@/domains/library/model/library';
import { cn } from '@/shared/lib/utils';

import { useWarmChapter } from '@/domains/reader/hooks/useWarmChapter';

import { noteSeries } from '../services/known';
import { useSession } from '@/shared/session/session';

import { BlankCover, Cover, useCoverUri } from './Cover';
import { Badge } from '@/shared/ui/atoms/badge';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Icon } from '@/shared/ui/atoms/icon';
import { Progress } from '@/shared/ui/atoms/misc';
import { ArrivingImage } from '@/shared/ui/molecules/Arriving';
import { FormatMark, formatName } from '@/shared/ui/molecules/FormatMark';
import { Obi } from '@/shared/ui/molecules/obi';
import { Seal } from '@/shared/ui/atoms/seal';
import { Stamp, UnreadDot } from '@/shared/ui/atoms/stamp';
import { Text } from '@/shared/ui/atoms/text';
import { t, tn } from '@/shared/i18n/i18n';

const HOVER_LIFT = Platform.select({
  web: 'transition-transform duration-100 group-hover:-translate-x-[3px] group-hover:-translate-y-[3px] group-hover:shadow-[3px_3px_0_0_hsl(var(--keyline))] group-active:-translate-x-px group-active:-translate-y-px',
  default: '',
});

/**
 * A cover on a shelf: the unread Stamp on its corner, 18+ top left, the progress pill inside the bottom edge,
 * and with `onToggleLibrary` the Seal in its lower right (stamped when in the library; the empty one shows on
 * hover on the web, or always with `showEmptySeal`).
 */
export const SeriesTile = memo(function SeriesTile({
  s,
  width,
  subtitle,
  onToggleLibrary,
  pending,
  saved,
  stamp = true,
  showEmptySeal,
  mark,
}: {
  s: Card;
  width: number;
  subtitle?: string;
  onToggleLibrary?: (s: Card) => void;
  pending?: boolean;
  /** Chapters of it saved on this device: a tick before the second line. */
  saved?: number;
  stamp?: boolean;
  showEmptySeal?: boolean;
  /** Among books: says that it is a comic (1.50.0). */
  mark?: boolean;
}) {
  const { client } = useSession();
  const fraction = readFraction(s);
  const inLibrary = !!s.in_library;
  return (
    <View style={{ width }} className="group">
      <Link href={`/series/${s.id}`} asChild>
        <Pressable testID={`series-${s.id}`} onPressIn={() => noteSeries(client, s)} accessibilityLabel={mark ? `${s.title}, ${formatName('comics')}` : s.title} style={{ width }} className="gap-2">
          <View className={cn('rounded-md', HOVER_LIFT)}>
            <Cover seriesId={s.id} poster={s.poster} title={s.title} width={width} />
            {s.adult || mark ? (
              <View className="absolute left-1.5 top-1.5 flex-row items-center gap-1">
                {s.adult ? <Badge variant="adult" label="18+" /> : null}
                {mark ? <FormatMark format="comics" /> : null}
              </View>
            ) : null}
            {fraction > 0 && fraction < 1 && s.unread > 0 && s.read > 0 ? <Progress variant="onart" value={fraction} /> : null}
          </View>
          <View className="gap-0.5">
            <Text numberOfLines={2} className="font-strong text-sm leading-[18px]">
              {s.title}
            </Text>
            <View className="flex-row items-center gap-1">
              {saved ? <Icon name="downloaded" size={12} className="text-success" /> : null}
              <Text numberOfLines={1} variant="caption" className="shrink text-muted-foreground">
                {subtitle ?? cardSubtitle(s)}
              </Text>
            </View>
          </View>
        </Pressable>
      </Link>
      {stamp && s.unread > 0 && (inLibrary || !onToggleLibrary) ? (
        <View pointerEvents="none" className="absolute -right-1.5 -top-1.5">
          <Stamp count={s.unread} label={tn('{n} unread', s.unread)} />
        </View>
      ) : null}
      {onToggleLibrary ? (
        <View className="absolute right-1.5" style={{ top: width * 1.5 - 40 }}>
          <Seal
            testID={`toggle-library-${s.id}`}
            inLibrary={inLibrary}
            pending={pending}
            hoverOnly={!showEmptySeal}
            onToggle={() => onToggleLibrary(s)}
            label={inLibrary ? t('Remove {title} from my library', { title: s.title }) : t('Add {title} to my library', { title: s.title })}
          />
        </View>
      ) : null}
    </View>
  );
});

/** "page 6 of 20" for a chapter in progress, or null. */
export function placeIn(next: Card['next']): string | null {
  const p = next?.progress;
  if (!p || p.completed || (!p.page && !p.pages)) return null;
  return p.pages ? t('page {n} of {pages}', { n: p.page + 1, pages: p.pages }) : t('page {n}', { n: p.page + 1 });
}

/**
 * A card for a series being read: small cover, the chapter and the place in it, a thin progress bar.
 * The cover opens the series (all its chapters), the rest goes on reading.
 */
export function ContinueCard({ s, width, coverWidth = 56, style }: { s: Card; width?: number; coverWidth?: number; style?: ViewStyle }) {
  const next = s.next;
  const warm = useWarmChapter();
  const place = placeIn(next);
  const inChapter = next?.progress && !next.progress.completed && next.progress.pages ? (next.progress.page + 1) / next.progress.pages : 0;
  return (
    <View
      testID={`continue-${s.id}`}
      style={[width ? { width } : undefined, style]}
      className="flex-row items-center gap-3 rounded-lg border-rule border-keyline bg-card p-2.5">
      <Link href={`/series/${s.id}`} asChild>
        <Pressable testID={`continue-${s.id}-series`} accessibilityLabel={t('Open {title}, all chapters', { title: s.title })} className={cn('rounded-sm', HOVER_LIFT)}>
          <Cover seriesId={s.id} poster={s.poster} style={{ width: coverWidth }} small />
        </Pressable>
      </Link>
      <Link href={next ? `/read/${next.id}` : `/series/${s.id}`} asChild>
        <Pressable
          testID={`continue-${s.id}-read`}
          onPressIn={() => next && warm(next.id)}
          accessibilityLabel={t('Continue {title}', { title: s.title })}
          className={cn('min-w-0 flex-1 justify-between gap-2 self-stretch rounded-md py-0.5', Platform.select({ web: 'hover:opacity-80' }))}>
          <View className="gap-0.5">
            <Text numberOfLines={1} variant="ui-strong">
              {s.title}
            </Text>
            <Text numberOfLines={2} variant="caption" className="text-muted-foreground">
              {next ? `${next.label}, ` : t('All read')}
              {next ? <Text variant="caption-strong" className={place ? 'text-seal-ink' : 'text-muted-foreground'}>{place ?? t('not started')}</Text> : null}
            </Text>
          </View>
          <Progress variant="thin" value={inChapter} />
        </Pressable>
      </Link>
    </View>
  );
}

/**
 * The Bookmark: the series' artwork (its banner, or its cover cropped from the top), the series named in an
 * onart CaptionBox, and the Obi that opens the chapter closing the panel. The artwork and "All chapters" open
 * the series page; the Obi goes on reading.
 */
export function Bookmark({
  s,
  art,
  label,
  meta,
  href,
  testID,
}: {
  s: Pick<Card, 'id' | 'title' | 'poster'>;
  /** URL of the series' banner; the cover when missing. */
  art?: string | null;
  label: string;
  meta?: string;
  href: `/read/${number}` | `/series/${number}`;
  testID?: string;
}) {
  const { uri, cacheKey } = useCoverUri(s.id, s.poster, 'l');
  const src = art ?? uri;
  return (
    <View testID={testID} className="overflow-hidden rounded-lg border-rule border-keyline bg-card">
      <Link href={`/series/${s.id}`} asChild>
        <Pressable testID={testID ? `${testID}-series` : undefined} accessibilityLabel={t('Open {title}, all chapters', { title: s.title })} className="aspect-video overflow-hidden bg-muted">
          <BlankCover seriesId={s.id} plain={!!src} />
          {src ? (
            <ArrivingImage
              of={src}
                  source={{ uri: src, cacheKey: art ? undefined : cacheKey }}
                  recyclingKey={src}
                  decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  contentPosition={art ? 'center' : 'top'}
                  accessibilityIgnoresInvertColors
                />
          ) : null}
          <View className="absolute bottom-2 left-2 right-2 flex-row items-end justify-between gap-2">
            <CaptionBox onart>{s.title}</CaptionBox>
            <View className="flex-row items-center gap-1.5 rounded-md border-rule border-keyline bg-background px-2.5 py-1.5">
              <Icon name="rows" size={14} />
              <Text variant="caption-strong">{t('All chapters')}</Text>
            </View>
          </View>
        </Pressable>
      </Link>
      <Link href={href} asChild>
        <Obi testID={testID ? `${testID}-read` : undefined} label={label} meta={meta} flush />
      </Link>
    </View>
  );
}

/** A row of tiles that scrolls sideways (phones), or any list given as children. */
export function Strip({ children, gap = 12 }: { children: ReactNode; gap?: number }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="-mx-4"
      contentContainerStyle={{ gap, paddingHorizontal: 16, paddingTop: 8, paddingRight: 24 }}>
      {children}
    </ScrollView>
  );
}

/** A new chapter: small cover, series, "Chapter 5, The ninth floor", the day (wide) and the seal dot or a tick. */
export const UpdateRow = memo(function UpdateRow({ u, showDay, testID }: { u: Update; showDay?: boolean; testID?: string }) {
  const read = !!u.progress?.completed;
  const warm = useWarmChapter();
  return (
    <Link href={`/read/${u.id}`} asChild>
      <Pressable
        testID={testID}
        onPressIn={() => warm(u.id)}
        accessibilityLabel={read ? t('{series}, {chapter}, read', { series: u.series_title, chapter: u.label }) : `${u.series_title}, ${u.label}`}
        className={cn(
          'min-h-[52px] flex-row items-center gap-3 border-b-hairline border-border py-2 pl-2 pr-1',
          Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }),
        )}>
        <Cover seriesId={u.series_id} poster={u.poster} style={{ width: 40 }} small />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} variant={read ? 'ui' : 'ui-strong'} className={read ? 'text-muted-foreground' : ''}>
            {u.series_title}
          </Text>
          <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
            {u.title && u.title !== u.label ? `${u.label}, ${u.title}` : u.label}
          </Text>
        </View>
        {showDay ? (
          <Text variant="caption" className="text-muted-foreground">
            {dayLabel(u.downloaded_at)}
          </Text>
        ) : null}
        <View className="w-6 items-center">
          {read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}
        </View>
      </Pressable>
    </Link>
  );
});
