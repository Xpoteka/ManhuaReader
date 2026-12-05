import { Link } from 'expo-router';
import { BookHeart, Check, Server, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, RefreshControl, SectionList, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { PageHeader } from '@/components/PageHeader';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Icon } from '@/components/ui/icon';
import { Segmented } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { Scope } from '@/lib/api';
import { groupByDay } from '@/lib/dates';
import { chapterDisplay } from '@/lib/metadata';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

export default function Updates() {
  const c = useColors();
  const [scope, setScope] = useState<Scope>('mine');
  const { data, error, loading, refreshing, reload } = useApi(`updates-${scope}`, (client) => client.updates(100, scope));
  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
  const sections = groupByDay(data ?? [], (u) => u.downloaded_at);
  const oldServer = (data ?? []).length > 0 && (data ?? []).every((u) => u.in_library === undefined);
  return (
    <SectionList
      testID="updates"
      className="flex-1 bg-background"
      sections={sections}
      keyExtractor={(u) => String(u.id)}
      contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, maxWidth: 900, width: '100%', alignSelf: 'center' }}
      ListHeaderComponent={
        <PageHeader title="Updates" testID="page-title" description="Chapters ManhuaScraper downloaded, newest first.">
          {!oldServer ? (
            <Segmented
              value={scope}
              onChange={setScope}
              options={[
                { value: 'mine', label: 'My library', icon: BookHeart, testID: 'updates-mine' },
                { value: 'server', label: 'Everything', icon: Server, testID: 'updates-server' },
              ]}
            />
          ) : null}
        </PageHeader>
      }
      renderSectionHeader={({ section }) => (
        <Text variant="label" className="mb-2 mt-5">
          {section.title}
        </Text>
      )}
      renderItem={({ item, index, section }) => {
        const read = item.progress?.completed;
        const first = index === 0;
        const last = index === section.data.length - 1;
        return (
          <Link href={`/read/${item.id}`} asChild>
            <Pressable
              className={cn(
                'flex-row items-center gap-3 border-x border-border bg-card px-3 py-2.5',
                first && 'rounded-t-xl border-t',
                last ? 'rounded-b-xl border-b' : 'border-b border-b-border/60',
                Platform.select({ web: 'transition-colors hover:bg-accent' }),
              )}>
              <Cover seriesId={item.series_id} poster={item.poster} style={{ width: 42 }} className="rounded-md" />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text numberOfLines={1} className={cn('text-[15px]', read ? 'text-muted-foreground' : 'font-semibold')}>
                  {item.series_title}
                </Text>
                <Text numberOfLines={1} className="text-sm text-muted-foreground">
                  {chapterDisplay(item)}
                </Text>
              </View>
              {scope === 'server' && item.in_library ? <Icon as={BookHeart} size={15} className="text-muted-foreground" /> : null}
              {read ? <Icon as={Check} size={18} className="text-muted-foreground" /> : <View className="mr-1 h-2.5 w-2.5 rounded-full bg-primary" />}
            </Pressable>
          </Link>
        );
      }}
      ListEmptyComponent={
        scope === 'mine' ? (
          <Empty icon={Sparkles} title="No new chapters in your library" text="New chapters of series you added show up here. Switch to Everything to see all downloads." />
        ) : (
          <Empty icon={Sparkles} title="No downloads yet" text="Chapters ManhuaScraper downloads show up here, newest first." />
        )
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
      stickySectionHeadersEnabled={false}
    />
  );
}
