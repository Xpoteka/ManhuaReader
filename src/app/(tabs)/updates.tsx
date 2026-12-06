/** Updates: new chapters as the server downloads them, headed by this week's Issue, one CaptionBox per day. */
import { useState } from 'react';
import { RefreshControl, SectionList, useWindowDimensions, View } from 'react-native';

import { PageHeader } from '@/components/PageHeader';
import { UpdateRow } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Issue } from '@/components/WeekCard';
import { CaptionBox } from '@/components/ui/caption-box';
import { Segmented } from '@/components/ui/segmented';
import type { Scope } from '@/lib/api';
import { groupByDay } from '@/lib/dates';
import { isoWeek, startOfWeek } from '@/lib/home';
import { WIDE_SCREEN } from '@/lib/layout';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

export default function Updates() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const [scope, setScope] = useState<Scope>('mine');
  const { data, error, loading, refreshing, reload } = useApi(`updates-${scope}`, (client) => client.updates(100, scope));
  if (loading) return <Loading label="Opening updates" />;
  if (error && !data) return <ErrorView title="Updates did not load" message={error} onRetry={() => reload()} />;
  const list = data ?? [];
  const sections = groupByDay(list, (u) => u.downloaded_at);
  const monday = startOfWeek().getTime();
  const thisWeek = list.filter((u) => u.downloaded_at && Date.parse(u.downloaded_at) >= monday).length;
  const where = scope === 'mine' ? 'in your library' : 'on your server';
  return (
    <SectionList
      testID="updates"
      className="flex-1 bg-background"
      sections={sections}
      keyExtractor={(u) => String(u.id)}
      contentContainerStyle={{ paddingHorizontal: wide ? 32 : 16, paddingBottom: 40, maxWidth: 960, width: '100%' }}
      ListHeaderComponent={
        <PageHeader title="Updates" testID="page-title" description="New chapters as your server downloads them.">
          <Issue
            testID="issue"
            stock="tamago"
            wide={wide}
            title={`Week ${isoWeek()}`}
            sub={thisWeek ? `${thisWeek} new ${thisWeek === 1 ? 'chapter' : 'chapters'} ${where} since Monday` : `Nothing new ${where} since Monday`}
          />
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
