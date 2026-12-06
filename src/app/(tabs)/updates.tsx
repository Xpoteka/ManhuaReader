/** Updates: new chapters as the server downloads them, one CaptionBox per day, for my library or everything. */
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, SectionList, useWindowDimensions, View } from 'react-native';

import { useTabBarSpace } from '@/components/AppNav';
import { PageHeader } from '@/components/PageHeader';
import { UpdateRow } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { CaptionBox } from '@/components/ui/caption-box';
import { Segmented } from '@/components/ui/segmented';
import type { Scope } from '@/lib/api';
import { groupByDay } from '@/lib/dates';
import { WIDE_SCREEN } from '@/lib/layout';
import { linkStamp } from '@/lib/links';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

export default function Updates() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const params = useLocalSearchParams<{ scope?: Scope; t?: string }>();
  const [scope, setScope] = useState<Scope>(params.scope ?? 'mine');
  // a link ("See more" on Home) says which updates to show; applied once per link
  const stamp = linkStamp(params);
  const [seen, setSeen] = useState(stamp);
  if (stamp !== seen) {
    setSeen(stamp);
    if (params.scope) setScope(params.scope);
  }
  const { data, error, loading, refreshing, reload } = useApi(`updates-${scope}`, (client) => client.updates(100, scope));
  if (loading) return <Loading label="Opening updates" />;
  if (error && !data) return <ErrorView title="Updates did not load" message={error} onRetry={() => reload()} />;
  const list = data ?? [];
  const sections = groupByDay(list, (u) => u.downloaded_at);
  return (
    <SectionList
      testID="updates"
      className="flex-1 bg-background"
      sections={sections}
      keyExtractor={(u) => String(u.id)}
      contentContainerStyle={{ paddingHorizontal: wide ? 32 : 16, paddingBottom: barSpace + 40, maxWidth: 960, width: '100%', alignSelf: 'center' }}
      ListHeaderComponent={
        <PageHeader title="Updates" testID="page-title" description="New chapters as your server downloads them.">
          <Segmented
            label="Which updates"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'mine', label: 'My library', testID: 'updates-mine' },
              { value: 'server', label: 'Everything', testID: 'updates-server' },
            ]}
          />
        </PageHeader>
      }
      renderSectionHeader={({ section }) => (
        <View className="mb-1 mt-4">
          <CaptionBox>{section.title}</CaptionBox>
        </View>
      )}
      renderItem={({ item }) => <UpdateRow u={item} testID={`update-${item.id}`} />}
      ListEmptyComponent={
        scope === 'mine' ? (
          <Empty title="No new chapters in your library" text="New chapters of series on your shelf show up here. Everything shows all downloads." />
        ) : (
          <Empty title="No downloads yet" text="Chapters your server downloads show up here, newest first." />
        )
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.text} />}
      stickySectionHeadersEnabled={false}
    />
  );
}
