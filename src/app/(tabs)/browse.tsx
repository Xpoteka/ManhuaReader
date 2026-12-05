/** Server library: everything ManhuaScraper has downloaded. Series can be added to My library. */
import { BookmarkCheck, BookmarkPlus, Search, Server } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { LibraryGrid, Toolbar } from '@/components/LibraryGrid';
import { PageHeader } from '@/components/PageHeader';
import { Empty, ErrorView, Loading } from '@/components/states';
import { FilterChip } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { SeriesCard } from '@/lib/api';
import { hasOwnLibrary, LibrarySort, sortSeries, withInLibrary } from '@/lib/library';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useApi } from '@/lib/useApi';

type Filter = 'all' | 'missing' | 'added';

export default function ServerLibrary() {
  const { account } = useSession();
  const shelf = useShelf();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('title');
  const [filter, setFilter] = useState<Filter>('all');
  const { data, error, loading, refreshing, reload, setData } = useApi('server-library', (client) => client.library('server'));
  const supported = data ? hasOwnLibrary(data) : true;

  const shown = useMemo(() => {
    const list = data ? sortSeries(data, sort, query, false) : [];
    if (filter === 'missing') return list.filter((s) => !s.in_library);
    if (filter === 'added') return list.filter((s) => s.in_library);
    return list;
  }, [data, sort, query, filter]);

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
  if (!data) return null;

  async function toggle(s: SeriesCard) {
    const want = !s.in_library;
    setData((cur) => (cur ? withInLibrary(cur, s.id, want) : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? withInLibrary(cur, s.id, !want) : cur));
  }

  const added = data.filter((s) => s.in_library).length;
  const host = account?.server.replace(/^https?:\/\//, '') ?? 'the server';

  const header = (
    <View className="gap-5 pb-5">
      <PageHeader
        title="Server library"
        testID="page-title"
        description={`Everything on ${host} · ${data.length} series${supported ? ` · ${added} in my library` : ''}`}
        className="pb-0"
      />
      <Toolbar query={query} onQuery={setQuery} placeholder="Search the server" sort={sort} onSort={setSort}>
        {supported ? (
          <>
            <FilterChip
              testID="filter-missing"
              icon={BookmarkPlus}
              label="Not in my library"
              active={filter === 'missing'}
              onPress={() => setFilter(filter === 'missing' ? 'all' : 'missing')}
            />
            <FilterChip
              testID="filter-added"
              icon={BookmarkCheck}
              label="In my library"
              active={filter === 'added'}
              onPress={() => setFilter(filter === 'added' ? 'all' : 'added')}
            />
          </>
        ) : null}
      </Toolbar>
      {shelf.error ? <Text className="text-sm text-destructive">{shelf.error}</Text> : null}
    </View>
  );

  return (
    <LibraryGrid
      testID="server-library"
      items={shown}
      header={header}
      refreshing={refreshing}
      onRefresh={() => reload(true)}
      onToggleLibrary={supported ? (s) => void toggle(s) : undefined}
      pending={shelf.pending}
      empty={
        data.length === 0 ? (
          <Empty icon={Server} title="Nothing downloaded yet" text="Series show up here once ManhuaScraper has downloaded chapters of them." />
        ) : (
          <Empty icon={Search} title="No series match" />
        )
      }
    />
  );
}
