/** My library: the series this user added, with "Continue reading" on top. */
import { router } from 'expo-router';
import { BookHeart, CircleAlert, Search, Server } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import { LibraryGrid, Toolbar } from '@/components/LibraryGrid';
import { PageHeader } from '@/components/PageHeader';
import { ContinueCard } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { FilterChip } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import { WIDE_SCREEN } from '@/lib/layout';
import { hasOwnLibrary, LibrarySort, sortSeries } from '@/lib/library';
import { useApi } from '@/lib/useApi';

export default function MyLibrary() {
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('title');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, loading, refreshing, reload } = useApi('my-library', async (client) => {
    const [library, cont] = await Promise.all([client.library('mine'), client.continueReading(12)]);
    return { library, cont };
  });
  const shown = useMemo(() => (data ? sortSeries(data.library, sort, query, unreadOnly) : []), [data, sort, query, unreadOnly]);

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
  if (!data) return null;

  const supported = hasOwnLibrary(data.library);
  const unread = data.library.reduce((n, s) => n + s.unread, 0);
  const empty = data.library.length === 0;
  const browse = () => router.navigate('/browse');
  const wide = width >= WIDE_SCREEN;

  const header = (
    <View className="gap-6 pb-5">
      <PageHeader
        title="My library"
        testID="page-title"
        description={
          empty ? 'Series you add show up here.' : `${data.library.length} series · ${unread} unread ${unread === 1 ? 'chapter' : 'chapters'}`
        }
        right={wide || empty ? null : <Button variant="outline" size="sm" title="Server library" icon={Server} onPress={browse} />}
        className="pb-0"
      />
      {!supported ? (
        <View testID="old-server" className="flex-row items-start gap-3 rounded-xl border border-primary/30 bg-primary/10 p-4">
          <Icon as={CircleAlert} size={18} className="mt-0.5 text-primary" />
          <Text className="flex-1 text-sm">
            This ManhuaScraper doesn’t keep a library per reader yet, so you see everything on the server. Update it to 2.4.0 or later to
            build your own library.
          </Text>
        </View>
      ) : null}
      {data.cont.length > 0 && !query ? (
        <View className="gap-3">
          <Text variant="h4">Continue reading</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3">
            {data.cont.map((s) => (
              <ContinueCard key={s.id} s={s} width={wide ? 300 : 264} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {!empty ? (
        <View className="gap-3">
          <Text variant="h4">All series</Text>
          <Toolbar query={query} onQuery={setQuery} placeholder="Search my library" sort={sort} onSort={setSort}>
            <FilterChip testID="unread-only" label="Unread" active={unreadOnly} onPress={() => setUnreadOnly(!unreadOnly)} />
          </Toolbar>
        </View>
      ) : null}
    </View>
  );

  return (
    <LibraryGrid
      testID="library"
      items={shown}
      header={header}
      refreshing={refreshing}
      onRefresh={() => reload(true)}
      empty={
        empty ? (
          <Empty
            icon={BookHeart}
            title="Your library is empty"
            text="Browse everything your ManhuaScraper has downloaded and add the series you follow. They stay here, apart from the rest.">
            <Button testID="empty-browse" title="Browse the server library" icon={Server} onPress={browse} />
          </Empty>
        ) : (
          <Empty icon={Search} title="No series match" text="Try another search, or turn off the Unread filter." />
        )
      }
    />
  );
}
