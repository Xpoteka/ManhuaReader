import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { SeriesTile } from '@/components/SeriesCard';
import { Chip, Empty, ErrorView, Icon, Loading, T } from '@/components/ui';
import { gridColumns } from '@/lib/layout';
import { LibrarySort, sortSeries } from '@/lib/library';
import { radius, useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

export default function Library() {
  const c = useColors();
  const { width: screen } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('title');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, loading, refreshing, reload } = useApi('library', async (client) => {
    const [library, cont] = await Promise.all([client.library(), client.continueReading(20)]);
    return { library, cont };
  });

  const content = measured || screen; // the tab bar takes room on the left on wide screens
  const cols = gridColumns(content);
  const gap = 12;
  const tile = Math.floor((content - gap * (cols + 1)) / cols);
  const shown = useMemo(() => (data ? sortSeries(data.library, sort, query, unreadOnly) : []), [data, sort, query, unreadOnly]);

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
  if (!data) return null;

  const header = (
    <View style={{ gap: 12, paddingBottom: 12 }}>
      <View style={[styles.search, { backgroundColor: c.card, borderColor: c.border }]}>
        <Icon name="magnify" size={20} color={c.muted} />
        <TextInput
          testID="search"
          value={query}
          onChangeText={setQuery}
          placeholder="Search your library"
          placeholderTextColor={c.muted}
          style={{ flex: 1, color: c.text, fontSize: 16, paddingVertical: 8 }}
          autoCorrect={false}
          clearButtonMode="while-editing"
        />
      </View>
      {data.cont.length > 0 && !query ? (
        <View style={{ gap: 8 }}>
          <T bold size={17}>Continue reading</T>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap }}>
            {data.cont.map((s) => (
              <SeriesTile
                key={s.id}
                s={s}
                width={Math.min(tile, 130)}
                subtitle={s.next ? `${s.next.label}${s.next.progress && !s.next.progress.completed ? ` · p. ${s.next.progress.page + 1}` : ''}` : undefined}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}
      <View style={styles.chips}>
        <T bold size={17} style={{ marginRight: 'auto' }}>
          Library <T muted>({shown.length})</T>
        </T>
        <Chip label="A–Z" active={sort === 'title'} onPress={() => setSort('title')} />
        <Chip label="Recent" active={sort === 'recent'} onPress={() => setSort('recent')} />
        <Chip label="Most unread" active={sort === 'unread'} onPress={() => setSort('unread')} />
        <Chip testID="unread-only" label="Unread" active={unreadOnly} onPress={() => setUnreadOnly(!unreadOnly)} />
      </View>
    </View>
  );

  return (
    <FlatList
      key={cols}
      testID="library"
      onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}
      data={shown}
      numColumns={cols}
      keyExtractor={(s) => String(s.id)}
      contentContainerStyle={{ padding: gap }}
      columnWrapperStyle={cols > 1 ? { gap, marginBottom: 16 } : undefined}
      ListHeaderComponent={header}
      ListEmptyComponent={
        data.library.length === 0 ? (
          <Empty
            icon="bookshelf"
            title="Nothing to read yet"
            text="Series show up here once ManhuaScraper has downloaded chapters of them."
          />
        ) : (
          <Empty icon="magnify" title="No series match" />
        )
      }
      renderItem={({ item }) => (
        <SeriesTile s={item} width={tile} subtitle={item.unread ? `${item.unread} unread` : `${item.chapters} chapters`} />
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
    />
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 10 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
});
