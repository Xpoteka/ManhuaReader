/**
 * The Library: one page for the reader's own shelf ("My library") and everything on the server. Seals mark
 * what is on the shelf. Offline, it shows what is saved on this device.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, TextInput, View } from 'react-native';

import { host, useTabBarSpace } from '@/components/AppNav';
import { useDeviceSheet } from '@/components/DeviceSheet';
import { PageHeader } from '@/components/PageHeader';
import { SeriesTile } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Balloon, useToast } from '@/components/ui/balloon';
import { Button } from '@/components/ui/button';
import type { IconName } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { FilterChip, Segmented } from '@/components/ui/segmented';
import { SealMark } from '@/components/ui/seal';
import { Text } from '@/components/ui/text';
import type { SeriesCard } from '@/lib/api';
import { useDownloads } from '@/lib/downloads';
import { useShelfGrid } from '@/lib/useShelfGrid';
import { type LibrarySort, sortSeries, withInLibrary } from '@/lib/library';
import { linkStamp } from '@/lib/links';
import { groupBySeries } from '@/lib/offline-types';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

type Scope = 'mine' | 'server';

export const SORT_OPTIONS: { value: LibrarySort; label: string; icon: IconName; testID: string }[] = [
  { value: 'title', label: 'A–Z', icon: 'sort-az', testID: 'sort-title' },
  { value: 'recent', label: 'Recent', icon: 'clock', testID: 'sort-recent' },
  { value: 'unread', label: 'Most unread', icon: 'eye', testID: 'sort-unread' },
];

export default function Library() {
  const c = useColors();
  const { account } = useSession();
  const shelf = useShelf();
  const downloads = useDownloads();
  const device = useDeviceSheet();
  const grid = useShelfGrid();
  const params = useLocalSearchParams<{ q?: string; scope?: Scope; focus?: string; t?: string }>();
  const [query, setQuery] = useState(params.q ?? '');
  const [scope, setScope] = useState<Scope | null>(params.scope ?? null);
  const search = useRef<ComponentRef<typeof TextInput>>(null);
  const [toast, say] = useToast();
  const barSpace = useTabBarSpace();
  // A link (Home's search, "See everything") says what to show: the scope, a search, the search field focused.
  // Library stays open as a tab, so each link carries a fresh stamp `t` and is applied once.
  const stamp = linkStamp(params);
  const [seen, setSeen] = useState(stamp);
  if (stamp !== seen) {
    setSeen(stamp);
    if (params.scope) setScope(params.scope);
    setQuery(params.q ?? '');
  }
  const wantsFocus = !!params.focus;
  useEffect(() => {
    if (wantsFocus) search.current?.focus();
  }, [stamp, wantsFocus]);
  const [sort, setSort] = useState<LibrarySort>('title');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [onDevice, setOnDevice] = useState(false);
  const { data, error, loading, refreshing, reload, setData } = useApi('library', (client) => client.library('server'));
  const me = useApi('me', (client) => client.me());
  const canAsk = !!me.data?.scraper;

  const savedBySeries = useMemo(() => {
    const m = new Map<number, number>();
    for (const g of groupBySeries(downloads.index)) m.set(g.seriesId, g.chapters.length);
    return m;
  }, [downloads.index]);

  // Offline: the series saved on this device stand in for the server's list.
  const offline = !!error && !data && downloads.supported && savedBySeries.size > 0;
  const offlineCards = useMemo<SeriesCard[]>(
    () =>
      groupBySeries(downloads.index).map((g) => ({
        id: g.seriesId,
        title: g.seriesTitle,
        cover: '',
        type: null,
        status: '',
        year: null,
        genres: [],
        adult: false,
        chapters: g.chapters.length,
        read: 0,
        unread: 0,
        last_read_at: null,
        latest_chapter: null,
        next: null,
        in_library: true,
      })),
    [downloads.index],
  );

  const all = useMemo(() => (offline ? offlineCards : (data ?? [])), [offline, offlineCards, data]);
  const shelfCount = all.filter((s) => s.in_library).length;
  const shownScope: Scope = scope ?? (shelfCount > 0 ? 'mine' : 'server');
  const shown = useMemo(() => {
    let list = sortSeries(all, sort, query, unreadOnly);
    if (shownScope === 'mine' && !offline) list = list.filter((s) => s.in_library);
    if (onDevice || offline) list = list.filter((s) => savedBySeries.has(s.id));
    return list;
  }, [all, sort, query, unreadOnly, shownScope, onDevice, offline, savedBySeries]);

  if (loading) return <Loading />;
  if (error && !data && !offline) return <ErrorView message={error} onRetry={() => reload()} />;

  async function toggle(s: SeriesCard) {
    const want = !s.in_library;
    setData((cur) => (cur ? withInLibrary(cur, s.id, want) : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? withInLibrary(cur, s.id, !want) : cur));
    else say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
  }

  const where = grid.wide ? host(account?.server) || 'the server' : 'the server';
  const line = offline ? `Offline, ${savedBySeries.size} series on this device` : `${shelfCount} on your shelf, ${all.length} on ${where}`;
  const nextSort = () => setSort(SORT_OPTIONS[(SORT_OPTIONS.findIndex((o) => o.value === sort) + 1) % SORT_OPTIONS.length].value);
  const sortNow = SORT_OPTIONS.find((o) => o.value === sort)!;

  const chips = (
    <>
      <FilterChip testID="unread-only" label="Unread only" active={unreadOnly} onPress={() => setUnreadOnly(!unreadOnly)} />
      {downloads.supported ? (
        <FilterChip
          testID="on-device"
          icon="downloaded"
          label="On this device"
          active={onDevice || offline}
          onPress={() => (offline ? device.open() : setOnDevice(!onDevice))}
        />
      ) : null}
    </>
  );

  const header = (
    <View className="gap-3 pb-4">
      <PageHeader
        title="Library"
        testID="page-title"
        description={line}
        className="pb-0"
        right={
          grid.wide || canAsk ? (
            <>
              {grid.wide ? (
                <View style={{ width: 300 }}>
                  <Input ref={search} testID="search" icon="search" value={query} onChangeText={setQuery} placeholder="Search everything" autoCorrect={false} />
                </View>
              ) : null}
              {canAsk ? (
                <Button testID="ask-for-series" title="Ask for a series" icon="plus" variant="outline" size="sm" onPress={() => router.push('/requests')} />
              ) : null}
            </>
          ) : null
        }
      />
      {!grid.wide ? (
        <Input
          ref={search}
          testID="search"
          icon="search"
          value={query}
          onChangeText={setQuery}
          placeholder={offline ? 'Search this device' : 'Search everything'}
          autoCorrect={false}
        />
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Segmented
          label="Which library"
          value={shownScope}
          onChange={setScope}
          options={[
            { value: 'mine', label: 'My library', testID: 'scope-mine' },
            { value: 'server', label: 'Everything', testID: 'scope-server' },
          ]}
        />
        <View className="flex-1" />
        {grid.wide ? (
          <Segmented label="Sort" value={sort} onChange={setSort} options={SORT_OPTIONS} />
        ) : (
          <Button
            variant="ghost"
            size="sm"
            icon="sort-az"
            title={sortNow.label}
            testID="sort"
            onPress={nextSort}
            accessibilityLabel={`Sort: ${sortNow.label}`}
          />
        )}
        {grid.wide ? chips : null}
      </View>
      {!grid.wide ? <View className="flex-row flex-wrap gap-2">{chips}</View> : null}
      {shelf.error ? (
        <Text className="text-destructive" variant="ui">
          {shelf.error}
        </Text>
      ) : null}
    </View>
  );

  const nothingOnShelf = shownScope === 'mine' && shelfCount === 0 && !offline;
  return (
    <View className="flex-1 bg-background">
      <FlatList
        key={grid.cols}
        testID="library"
        className="flex-1"
        onLayout={(e) => grid.onLayout(e.nativeEvent.layout.width)}
        data={shown}
        numColumns={grid.cols}
        keyExtractor={(s) => String(s.id)}
        contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: barSpace + 40 }}
        columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
        ListHeaderComponent={header}
        ListEmptyComponent={
          nothingOnShelf ? (
            <Empty
              testID="library-empty"
              title="Nothing on your shelf yet"
              text="Add series from everything on your server. Your shelf keeps them apart from the rest.">
              <Button testID="empty-browse" title="Show everything" onPress={() => setScope('server')} />
            </Empty>
          ) : all.length === 0 ? (
            <Empty title="Nothing on the server yet" text="Series show up here once ManhuaScraper has downloaded chapters of them." />
          ) : (
            <Empty symbol="sweat" stock="tamago" title="No series match" text="Try another search, or turn off a filter." />
          )
        }
        renderItem={({ item }) => {
          const saved = savedBySeries.get(item.id);
          return (
            <SeriesTile
              s={item}
              width={grid.tile}
              saved={saved}
              stamp={!offline}
              subtitle={offline ? `${saved} ${saved === 1 ? 'chapter' : 'chapters'} saved` : undefined}
              onToggleLibrary={offline ? undefined : (s) => void toggle(s)}
              pending={shelf.pending === item.id}
            />
          );
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.text} />}
      />
      {toast && !offline ? (
        <View className="absolute left-4 right-4 items-start" style={{ bottom: barSpace + 16 }} pointerEvents="none">
          <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="library-toast">
            {toast}
          </Balloon>
        </View>
      ) : null}
      {offline ? (
        <View className="absolute left-4 right-4 items-start" style={{ bottom: barSpace + 16 }} pointerEvents="none">
          <Balloon toast symbol="asleep" testID="offline-balloon">
            You are offline. Showing what is on this device.
          </Balloon>
        </View>
      ) : null}
    </View>
  );
}
