import { Link } from 'expo-router';
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { Empty, ErrorView, Icon, Loading, T } from '@/components/ui';
import { groupByDay } from '@/lib/dates';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

export default function Updates() {
  const c = useColors();
  const { data, error, loading, refreshing, reload } = useApi('updates', (client) => client.updates(100));
  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
  const sections = groupByDay(data ?? [], (u) => u.downloaded_at);
  return (
    <SectionList
      testID="updates"
      sections={sections}
      keyExtractor={(u) => String(u.id)}
      contentContainerStyle={{ padding: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}
      renderSectionHeader={({ section }) => (
        <T bold muted style={{ marginTop: 12, marginBottom: 6, backgroundColor: c.bg }}>
          {section.title}
        </T>
      )}
      renderItem={({ item }) => {
        const read = item.progress?.completed;
        return (
          <Link href={`/read/${item.id}`} asChild>
            <Pressable style={StyleSheet.flatten([styles.row, { backgroundColor: c.card }])}>
              <Cover seriesId={item.series_id} style={{ width: 44 }} />
              <View style={{ flex: 1 }}>
                <T numberOfLines={1} bold style={read ? { color: c.muted } : undefined}>
                  {item.series_title}
                </T>
                <T muted numberOfLines={1}>
                  {item.label}
                  {item.title && item.title !== item.label ? ` · ${item.title}` : ''}
                </T>
              </View>
              {read ? <Icon name="check" color={c.muted} /> : <View style={[styles.dot, { backgroundColor: c.accent }]} />}
            </Pressable>
          </Link>
        );
      }}
      ListEmptyComponent={<Empty icon="new-box" title="No downloads yet" text="Chapters ManhuaScraper downloads show up here, newest first." />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
      stickySectionHeadersEnabled={false}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 10, marginBottom: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
});
