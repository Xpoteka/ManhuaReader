/** The shared layout of "My library" and "Server library": header, toolbar, then a grid of covers. */
import { ArrowDownAZ, Clock, Eye, Search } from 'lucide-react-native';
import { ReactElement, ReactNode, useState } from 'react';
import { FlatList, RefreshControl, useWindowDimensions, View } from 'react-native';

import type { SeriesCard } from '@/lib/api';
import { gridColumns, WIDE_SCREEN } from '@/lib/layout';
import type { LibrarySort } from '@/lib/library';
import { useColors } from '@/lib/theme';

import { SeriesTile } from './SeriesCard';
import { Input } from './ui/input';
import { Segmented } from './ui/segmented';

export const SORT_OPTIONS = [
  { value: 'title' as const, label: 'A–Z', icon: ArrowDownAZ, testID: 'sort-title' },
  { value: 'recent' as const, label: 'Recent', icon: Clock, testID: 'sort-recent' },
  { value: 'unread' as const, label: 'Most unread', icon: Eye, testID: 'sort-unread' },
];

export function useGrid(gap = 16, padding = 20) {
  const { width: screen } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const content = (measured || (screen >= WIDE_SCREEN ? screen - 256 : screen)) - padding * 2;
  const cols = gridColumns(content + padding * 2);
  const tile = Math.floor((content - gap * (cols - 1)) / cols);
  return { cols, tile, gap, padding, content, onLayout: (w: number) => setMeasured(Math.round(w)) };
}

export function Toolbar({
  query,
  onQuery,
  placeholder,
  sort,
  onSort,
  children,
}: {
  query: string;
  onQuery: (q: string) => void;
  placeholder: string;
  sort: LibrarySort;
  onSort: (s: LibrarySort) => void;
  children?: ReactNode;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      <View className="min-w-0 flex-1" style={{ minWidth: 220 }}>
        <Input
          testID="search"
          icon={Search}
          value={query}
          onChangeText={onQuery}
          placeholder={placeholder}
          autoCorrect={false}
          clearButtonMode="while-editing"
          className="h-10"
        />
      </View>
      <Segmented value={sort} options={SORT_OPTIONS} onChange={onSort} />
      {children}
    </View>
  );
}

export function LibraryGrid({
  testID,
  items,
  header,
  empty,
  refreshing,
  onRefresh,
  onToggleLibrary,
  pending,
}: {
  testID: string;
  items: SeriesCard[];
  header: ReactElement;
  empty: ReactElement;
  refreshing: boolean;
  onRefresh: () => void;
  onToggleLibrary?: (s: SeriesCard) => void;
  pending?: number | null;
}) {
  const c = useColors();
  const { cols, tile, gap, padding, onLayout } = useGrid();
  return (
    <FlatList
      key={cols}
      testID={testID}
      className="flex-1 bg-background"
      onLayout={(e) => onLayout(e.nativeEvent.layout.width)}
      data={items}
      numColumns={cols}
      keyExtractor={(s) => String(s.id)}
      contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: 32 }}
      columnWrapperStyle={cols > 1 ? { gap, marginBottom: 22 } : undefined}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      renderItem={({ item }) => <SeriesTile s={item} width={tile} onToggleLibrary={onToggleLibrary} pending={pending === item.id} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.accent} />}
    />
  );
}
