import { ScrollView } from 'react-native';

import { labelOf, type LibraryFilters, MEDIA, myStateLabel, sameCredit } from '../model/library';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { t } from '@/shared/i18n/i18n';

/**
 * The filters that are on, as chips beside the toolbar: tapping one turns it off. One line that scrolls
 * sideways. Wide screens only (1.15.0): a phone has no room for them, there the Filter button counts them
 * and the sheet's rows say which.
 */
export function ActiveFilters({ filters, onChange }: { filters: LibraryFilters; onChange: (f: LibraryFilters) => void }) {
  const chips: { key: string; label: string; off: LibraryFilters }[] = [];
  for (const v of filters.media ?? [])
    chips.push({
      key: `media-${v}`,
      label: MEDIA.find((m) => m.value === v)?.label ?? v,
      off: { ...filters, media: (filters.media ?? []).filter((x) => x !== v) },
    });
  if (filters.onDevice) chips.push({ key: 'device', label: t('On this device'), off: { ...filters, onDevice: false } });
  if (filters.unread) chips.push({ key: 'unread', label: t('Unread'), off: { ...filters, unread: false } });
  if (filters.adultOnly) chips.push({ key: 'adult-only', label: t('Only 18+'), off: { ...filters, adultOnly: false } });
  if (filters.released !== 'any')
    chips.push({
      key: 'released',
      label: { day: t('Released today'), week: t('Released this week'), month: t('Released this month') }[filters.released],
      off: { ...filters, released: 'any' },
    });
  for (const v of filters.mine ?? [])
    chips.push({ key: `m-${v}`, label: myStateLabel(v), off: { ...filters, mine: (filters.mine ?? []).filter((x) => x !== v) } });
  for (const v of filters.status) chips.push({ key: `s-${v}`, label: labelOf(v), off: { ...filters, status: filters.status.filter((x) => x !== v) } });
  for (const v of filters.types) chips.push({ key: `t-${v}`, label: labelOf(v), off: { ...filters, types: filters.types.filter((x) => x !== v) } });
  for (const v of filters.genres) chips.push({ key: `g-${v}`, label: t(v), off: { ...filters, genres: filters.genres.filter((x) => x !== v) } });
  for (const v of filters.tags ?? [])
    chips.push({ key: `tag-${v}`, label: t('Tag: {v}', { v: t(v) }), off: { ...filters, tags: (filters.tags ?? []).filter((x) => x !== v) } });
  for (const c of filters.staff ?? [])
    chips.push({ key: `staff-${c.name}`, label: c.name, off: { ...filters, staff: (filters.staff ?? []).filter((x) => !sameCredit(x, c)) } });
  for (const c of filters.studios ?? [])
    chips.push({ key: `studio-${c.name}`, label: c.name, off: { ...filters, studios: (filters.studios ?? []).filter((x) => !sameCredit(x, c)) } });
  if (!chips.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="active-filters" contentContainerClassName="items-center gap-2">
      {chips.map((c) => (
        <FilterChip key={c.key} testID={`active-${c.key}`} label={c.label} active onPress={() => onChange(c.off)} />
      ))}
    </ScrollView>
  );
}
