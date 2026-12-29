/** Pieces of the series page's header: the title, the badges, the library row, and the tabs under it. */
import { View } from 'react-native';

import type { SeriesDetail } from '../model/types';
import { publishedRange, scoreLabel } from '../model/metadata';
import { MY_STATUSES, myStatusLabel } from '@/domains/library/model/library';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Skeleton } from '@/shared/ui/atoms/misc';
import { Loader } from '@/shared/ui/atoms/loader';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import { t, tn } from '@/shared/i18n/i18n';

export type SeriesTab = 'chapters' | 'about';

/** The title, another title it goes by, and its people. */
export function SeriesTitleBlock({ s, wide, waiting }: { s: SeriesDetail; wide: boolean; /** Only the card is known yet: the lines to come keep their room. */ waiting?: boolean }) {
  const people = [...new Set([...s.authors, ...s.artists])];
  const altTitle = s.alt_titles.find((t) => t && t !== s.title);
  return (
    <View className="gap-1.5">
      <Text variant={wide ? 'title-xl' : 'title'} testID="series-title">
        {s.title}
      </Text>
      {waiting ? (
        <>
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-5 w-2/5" />
        </>
      ) : null}
      {altTitle ? (
        <Text numberOfLines={1} variant="muted">
          {altTitle}
        </Text>
      ) : null}
      {people.length ? (
        <Text variant="muted" numberOfLines={2}>
          {people.join(', ')}
        </Text>
      ) : null}
    </View>
  );
}

/** Type, status, when it came out, the score, 18+. */
export function SeriesBadges({ s }: { s: SeriesDetail }) {
  const status = s.status && s.status !== 'unknown' ? t(s.status[0].toUpperCase() + s.status.slice(1)) : null;
  const score = scoreLabel({
    score: s.score ?? null,
    rating: s.rating ?? null,
  });
  const published = publishedRange({
    start_date: s.start_date ?? null,
    end_date: s.end_date ?? null,
    status: s.status,
  });
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {s.type ? <Badge label={t(s.type)} /> : null}
      {status ? <Badge label={status} /> : null}
      {published ? <Badge label={published} /> : s.year ? <Badge label={s.year} /> : null}
      {score ? (
        <Badge testID="score">
          <Icon name="star" size={12} />
          <Text>{score}</Text>
        </Badge>
      ) : null}
      {s.adult ? <Badge variant="adult" label="18+" /> : null}
    </View>
  );
}

/** On the shelf or not, the reader's own status, and how many chapters (unread). */
export function SeriesLibraryRow({
  s,
  pending,
  error,
  onToggle,
  onPickStatus,
}: {
  s: SeriesDetail;
  pending: boolean;
  error: string | null;
  onToggle: () => void;
  onPickStatus: () => void;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
        {typeof s.in_library === 'boolean' ? (
          <Button
            testID="toggle-library"
            variant="outline"
            size="sm"
            busy={pending}
            onPress={onToggle}
            accessibilityLabel={s.in_library ? t('{title} is in my library. Remove it', { title: s.title }) : t('Add {title} to my library', { title: s.title })}>
            {s.in_library ? <SealMark size={18} flat className="border-0" /> : <Icon name="plus" size={16} />}
            <Text>{s.in_library ? t('In my library') : t('Add to library')}</Text>
          </Button>
        ) : null}
        {s.in_library && s.my_status ? (
          <Button
            testID="my-status"
            variant="outline"
            size="sm"
            onPress={onPickStatus}
            accessibilityLabel={t('My status: {myStatusLabel}. Change it', { myStatusLabel: myStatusLabel(s.my_status) })}>
            <Icon name={MY_STATUSES.find((o) => o.value === s.my_status)?.icon ?? 'clock'} size={16} />
            <Text>{myStatusLabel(s.my_status)}</Text>
            <Icon name="chevron" size={14} className="text-muted-foreground" style={{ transform: [{ rotate: '90deg' }] }} />
          </Button>
        ) : null}
        <Text variant="caption" className="text-muted-foreground" testID="series-facts">
          {s.total_chapters > s.chapters ? tn('{n} of {total} chapters', s.chapters, { total: s.total_chapters }) : tn('{n} chapters', s.chapters)}, {tn('{n} unread', s.unread)}
        </Text>
      </View>
      {error ? (
        <Text variant="ui" className="text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** The two parts of the page, in a bar that stays under the top bar while the page scrolls. */
export function SeriesTabs({
  tab,
  onTab,
  pad,
  busy,
  sortable,
  newestFirst,
  onSort,
  onJump,
}: {
  tab: SeriesTab;
  onTab: (tab: SeriesTab) => void;
  pad: number;
  busy: boolean;
  /** More than one chapter: the order can be turned round. */
  sortable: boolean;
  newestFirst: boolean;
  onSort: () => void;
  /** A long list: find a chapter in it. */
  onJump?: () => void;
}) {
  return (
    <View className="bg-background" style={{ paddingHorizontal: pad }}>
      <View className="flex-row items-center gap-3 border-b-hairline border-border pb-3 pt-5">
        <Segmented
          value={tab}
          onChange={onTab}
          label={t('Chapters or about the series')}
          options={[
            { value: 'chapters', label: t('Chapters'), testID: 'tab-chapters' },
            { value: 'about', label: t('series::About'), testID: 'tab-about' },
          ]}
        />
        {busy ? <Loader /> : null}
        <View className="flex-1" />
        {tab === 'chapters' && onJump ? <IconButton testID="jump-chapters" icon="search" size="sm" label={t('Go to chapter')} onPress={onJump} /> : null}
        {tab === 'chapters' && sortable ? (
          <Button
            testID="sort-chapters"
            variant="ghost"
            size="sm"
            title={newestFirst ? t('Newest first') : t('Oldest first')}
            icon={newestFirst ? 'sort-down' : 'sort-up'}
            onPress={onSort}
          />
        ) : null}
      </View>
    </View>
  );
}
