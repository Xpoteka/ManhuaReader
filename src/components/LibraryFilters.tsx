/**
 * The Library's sort and filter sheets. Sort: one of six orders, and which way round. Filters: the
 * reader's own status (My library), reading state, when the newest chapter came, status, type, genres and tags (only the values the
 * library has, most common first). Filters of different kinds all have to match; within one kind, any value does.
 */
import { useState } from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import {
  activeFilters,
  filterChoices,
  labelOf,
  type LibraryFilters,
  type LibrarySort,
  type LibraryView,
  MY_STATUSES,
  myStatusLabel,
  NO_FILTERS,
  type ReadState,
  type ReleasedWithin,
  SORTS,
} from '@/lib/library';
import type { ListStatus, SeriesCard } from '@/lib/api';
import { cn } from '@/lib/utils';

import { SheetFrame } from './Sheet';
import { Button } from './ui/button';
import { Icon, type IconName } from './ui/icon';
import { FilterChip } from './ui/segmented';
import { Text } from './ui/text';

const SORT_ICONS: Record<LibrarySort, IconName> = {
  title: 'sort-az',
  released: 'updates',
  recent: 'clock',
  unread: 'eye',
  chapters: 'pages',
  added: 'plus',
};

export const READ_STATES: { value: ReadState; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'unread', label: 'Unread chapters' },
  { value: 'new', label: 'Not started' },
  { value: 'reading', label: 'Reading' },
  { value: 'finished', label: 'All read' },
];

export const RELEASED: { value: ReleasedWithin; label: string }[] = [
  { value: 'any', label: 'Any time' },
  { value: 'day', label: 'Last 24 hours' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
];

export function SortSheet({
  visible,
  view,
  onChange,
  onClose,
}: {
  visible: boolean;
  view: LibraryView;
  onChange: (sort: LibrarySort, reverse: boolean) => void;
  onClose: () => void;
}) {
  return (
    <SheetFrame visible={visible} onClose={onClose} testID="sort-sheet">
      <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">
        Sort by
      </Text>
      {SORTS.map((o) => {
        const on = view.sort === o.value;
        return (
          <Pressable
            key={o.value}
            testID={`sort-${o.value}`}
            role="radio"
            aria-checked={on}
            onPress={() => {
              onChange(o.value, on ? !view.reverse : false);
              onClose();
            }}
            className={cn('min-h-12 flex-row items-center gap-3 rounded-md px-3 py-1.5 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
            <Icon name={SORT_ICONS[o.value]} size={18} className={on ? 'text-foreground' : 'text-muted-foreground'} />
            <View className="min-w-0 flex-1">
              <Text variant={on ? 'ui-strong' : 'ui'}>{o.label}</Text>
              <Text variant="caption" className="text-muted-foreground">
                {on && view.reverse ? 'The other way round' : o.line}
              </Text>
            </View>
            {on ? <Icon name={view.reverse ? 'sort-up' : 'sort-down'} size={18} /> : null}
          </Pressable>
        );
      })}
      <Text variant="caption" className="px-3 pt-1 text-muted-foreground">
        Choose the same one again to turn it round.
      </Text>
    </SheetFrame>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2 px-3 py-2.5">
      <Text variant="caption-strong" className="text-muted-foreground">
        {title}
      </Text>
      <View className="flex-row flex-wrap gap-2">{children}</View>
    </View>
  );
}

export function FilterSheet({
  visible,
  filters,
  series,
  shown,
  onChange,
  onClose,
}: {
  visible: boolean;
  filters: LibraryFilters;
  /** The series the filters choose from (this scope), to offer only values that are there. */
  series: SeriesCard[];
  /** How many series show with these filters. */
  shown: number;
  onChange: (f: LibraryFilters) => void;
  onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const choices = filterChoices(series);
  const flip = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const mine: ListStatus[] = filters.mine ?? [];
  const tags = filters.tags ?? [];
  const [allTags, setAllTags] = useState(false);
  // the picked tags first, then the most common ones; all of them on request
  const tagChoices = [...choices.tags.filter(([v]) => tags.includes(v)), ...choices.tags.filter(([v]) => !tags.includes(v)).slice(0, allTags ? undefined : 30)];
  for (const t of tags) if (!tagChoices.some(([v]) => v === t)) tagChoices.unshift([t, 0]);
  const n = activeFilters(filters);
  return (
    <SheetFrame visible={visible} onClose={onClose} testID="filter-sheet">
      <View className="flex-row items-center justify-between px-3 py-1">
        <Text variant="subheading">Filters</Text>
        <Button testID="filters-clear" title="Clear all" variant="link" size="sm" disabled={!n} onPress={() => onChange(NO_FILTERS)} />
      </View>
      <ScrollView style={{ maxHeight: Math.max(260, height * 0.62) }} contentContainerStyle={{ paddingBottom: 8 }}>
        {choices.mine.length || mine.length ? (
          <Group title="My status">
            {MY_STATUSES.filter((o) => mine.includes(o.value) || choices.mine.some(([v]) => v === o.value)).map((o) => (
              <FilterChip
                key={o.value}
                testID={`filter-mine-${o.value}`}
                label={`${o.label} ${choices.mine.find(([v]) => v === o.value)?.[1] ?? 0}`}
                active={mine.includes(o.value)}
                onPress={() => onChange({ ...filters, mine: flip(mine, o.value) })}
              />
            ))}
          </Group>
        ) : null}
        <Group title="Reading">
          {READ_STATES.map((o) => (
            <FilterChip
              key={o.value}
              testID={`filter-read-${o.value}`}
              label={o.label}
              active={filters.read === o.value}
              onPress={() => onChange({ ...filters, read: o.value })}
            />
          ))}
        </Group>
        <Group title="Newest chapter">
          {RELEASED.map((o) => (
            <FilterChip
              key={o.value}
              testID={`filter-released-${o.value}`}
              label={o.label}
              active={filters.released === o.value}
              onPress={() => onChange({ ...filters, released: o.value })}
            />
          ))}
        </Group>
        {choices.status.length > 1 || filters.status.length ? (
          <Group title="Status">
            {choices.status.map(([v, count]) => (
              <FilterChip
                key={v}
                testID={`filter-status-${v}`}
                label={`${labelOf(v)} ${count}`}
                active={filters.status.includes(v)}
                onPress={() => onChange({ ...filters, status: flip(filters.status, v) })}
              />
            ))}
          </Group>
        ) : null}
        {choices.types.length > 1 || filters.types.length ? (
          <Group title="Type">
            {choices.types.map(([v, count]) => (
              <FilterChip
                key={v}
                testID={`filter-type-${v}`}
                label={`${labelOf(v)} ${count}`}
                active={filters.types.includes(v)}
                onPress={() => onChange({ ...filters, types: flip(filters.types, v) })}
              />
            ))}
          </Group>
        ) : null}
        {choices.genres.length ? (
          <Group title="Genres, any of">
            {choices.genres.map(([v, count]) => (
              <FilterChip
                key={v}
                testID={`filter-genre-${v}`}
                label={`${v} ${count}`}
                active={filters.genres.includes(v)}
                onPress={() => onChange({ ...filters, genres: flip(filters.genres, v) })}
              />
            ))}
          </Group>
        ) : null}
        {tagChoices.length ? (
          <Group title="Tags, any of">
            {tagChoices.map(([v, count]) => (
              <FilterChip
                key={v}
                testID={`filter-tag-${v}`}
                label={`${v} ${count}`}
                active={tags.includes(v)}
                onPress={() => onChange({ ...filters, tags: flip(tags, v) })}
              />
            ))}
            {choices.tags.length > 30 + tags.length ? (
              <Button
                testID="filter-tags-more"
                variant="link"
                size="sm"
                title={allTags ? 'Fewer tags' : `All ${choices.tags.length} tags`}
                onPress={() => setAllTags(!allTags)}
              />
            ) : null}
          </Group>
        ) : null}
      </ScrollView>
      <View className="px-3 pt-2">
        <Button testID="filters-done" title={shown === 1 ? 'Show 1 series' : `Show ${shown} series`} onPress={onClose} />
      </View>
    </SheetFrame>
  );
}

/** The filters that are on, as chips under the toolbar: tapping one turns it off. */
export function ActiveFilters({ filters, onChange }: { filters: LibraryFilters; onChange: (f: LibraryFilters) => void }) {
  const chips: { key: string; label: string; off: LibraryFilters }[] = [];
  if (filters.read !== 'any' && filters.read !== 'unread')
    chips.push({ key: 'read', label: READ_STATES.find((r) => r.value === filters.read)!.label, off: { ...filters, read: 'any' } });
  if (filters.released !== 'any')
    chips.push({
      key: 'released',
      label: { day: 'New today', week: 'New this week', month: 'New this month' }[filters.released],
      off: { ...filters, released: 'any' },
    });
  for (const v of filters.mine ?? [])
    chips.push({ key: `m-${v}`, label: myStatusLabel(v) ?? v, off: { ...filters, mine: (filters.mine ?? []).filter((x) => x !== v) } });
  for (const v of filters.status) chips.push({ key: `s-${v}`, label: labelOf(v), off: { ...filters, status: filters.status.filter((x) => x !== v) } });
  for (const v of filters.types) chips.push({ key: `t-${v}`, label: labelOf(v), off: { ...filters, types: filters.types.filter((x) => x !== v) } });
  for (const v of filters.genres) chips.push({ key: `g-${v}`, label: v, off: { ...filters, genres: filters.genres.filter((x) => x !== v) } });
  for (const v of filters.tags ?? [])
    chips.push({ key: `tag-${v}`, label: `Tag: ${v}`, off: { ...filters, tags: (filters.tags ?? []).filter((x) => x !== v) } });
  if (!chips.length) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-2" testID="active-filters">
      {chips.map((c) => (
        <FilterChip key={c.key} testID={`active-${c.key}`} label={c.label} active onPress={() => onChange(c.off)} />
      ))}
    </View>
  );
}
