/**
 * A page of the Filter sheet (LibraryFilters.tsx): the values of one kind of filter as chips, the picked
 * ones first, then the most common; a search field when there are many; "Show more" past the first few.
 */
import { View } from 'react-native';

import { Button, IconButton } from '@/shared/ui/molecules/button';
import type { IconName } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { Text } from '@/shared/ui/atoms/text';
import { t } from '@/shared/i18n/i18n';

/** One value of a page: a chip. */
export type Choice = { key: string; label: string; count?: number; icon?: IconName; active: boolean; press: () => void; search?: string };

/** How many chips a long page shows before "Show more". */
export const FIRST = 40;
/** A page with more choices than this gets a search field. */
const SEARCH_FROM = 16;

export function FilterValuePage({
  info,
  all,
  query,
  setQuery,
  limit,
  setLimit,
  picked,
  onClear,
  onBack,
  firstHeight,
  cap,
}: {
  info: { title: string; hint?: string };
  all: Choice[];
  query: string;
  setQuery: (query: string) => void;
  limit: number;
  setLimit: (limit: number) => void;
  /** Something is picked on this page: it can be cleared. */
  picked: boolean;
  onClear: () => void;
  onBack: () => void;
  /** The first page's height: this page is as tall at the least. */
  firstHeight: number;
  cap: number;
}) {
  const q = query.trim().toLowerCase();
  // the picked ones first, then the most common; a search looks through all of them
  const found = q ? all.filter((c) => (c.search ?? c.label.toLowerCase()).includes(q)) : [...all.filter((c) => c.active), ...all.filter((c) => !c.active)];
  const list = found.slice(0, limit);
  return (
    <>
      <View className="h-11 flex-row items-center gap-1 pr-3">
        <IconButton testID="filter-back" icon="back" label={t('Back to all filters')} size="sm" className="w-10" onPress={onBack} />
        <Text variant="subheading" testID="filter-page-title" numberOfLines={1} className="min-w-0 flex-1">
          {info.title}
        </Text>
        <Button
          testID="filter-page-clear"
          title={t('Clear')}
          variant="link"
          size="sm"
          disabled={!picked}
          onPress={onClear}
        />
      </View>
      <View style={{ minHeight: Math.max(0, firstHeight), maxHeight: cap }}>
        {info.hint ? (
          <Text variant="caption" className="px-3 pb-1 text-muted-foreground">
            {info.hint}
          </Text>
        ) : null}
        {all.length > SEARCH_FROM ? (
          <View className="px-3 pb-2 pt-1">
            <Input
              testID="filter-search"
              icon="search"
              placeholder={t('Search {n} {title}', { n: all.length, title: info.title.toLowerCase() })}
              accessibilityLabel={t('Search {title}', { title: info.title.toLowerCase() })}
              value={query}
              onChangeText={(t) => {
                setQuery(t);
                setLimit(FIRST);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
          </View>
        ) : null}
        <SheetScroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 8 }}>
          <View className="flex-row flex-wrap gap-2 px-3 py-1.5">
            {list.map((c) => (
              <FilterChip
                key={c.key}
                testID={c.key}
                icon={c.icon}
                label={c.count === undefined ? c.label : `${c.label} ${c.count}`}
                active={c.active}
                onPress={c.press}
              />
            ))}
            {found.length > list.length ? (
              <Button
                testID="filter-more"
                variant="link"
                size="sm"
                title={t('Show more, {n} left', { n: found.length - list.length })}
                onPress={() => setLimit(limit + 100)}
              />
            ) : null}
          </View>
          {!found.length ? (
            <Text variant="muted" testID="filter-none" className="px-3 py-2">
              {q ? t('Nothing here matches “{query}”.', { query: query.trim() }) : t('Nothing to choose from here.')}
            </Text>
          ) : null}
        </SheetScroll>
      </View>
    </>
  );
}
