/**
 * The Library: one page for the reader's own shelf ("My library") and everything on the server. Seals mark
 * what is on the shelf. Search, six sorts (Just released among them) and filters (reading state, newest
 * chapter, status, type, genres, tags), kept on this device. Offline, it shows what is saved on this device.
 * A link with `?tag=` (a tag on a series page, 1.9.0) shows everything with that tag.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, TextInput, View } from 'react-native';

import { BookShelf } from '@/components/books/BookShelf';
import { Refresh } from '@/components/Refresh';
import { host, useTabBarSpace } from '@/components/AppNav';
import { AdultChip } from '@/components/AdultSwitch';
import { useDeviceSheet } from '@/components/DeviceSheet';
import { ActiveFilters, FilterSheet, SortSheet } from '@/components/LibraryFilters';
import { PageHeader } from '@/components/PageHeader';
import { SeriesTile } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Balloon, useToast } from '@/components/ui/balloon';
import { Button, IconButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FilterChip, Segmented } from '@/components/ui/segmented';
import { SealMark } from '@/components/ui/seal';
import { Text } from '@/components/ui/text';
import type { SeriesCard } from '@/lib/api';
import { useDownloads } from '@/lib/downloads';
import { useShelfGrid } from '@/lib/useShelfGrid';
import { activeFilters, applyView, type LibraryFilters, type LibrarySort, NO_FILTERS, SORTS, withInLibrary } from '@/lib/library';
import { linkStamp } from '@/lib/links';
import { useMe } from '@/lib/me';
import { groupBySeries } from '@/lib/offline-types';
import { type LibraryKindPick, usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useApi } from '@/lib/useApi';

type Scope = 'mine' | 'server';

/**
 * With books on the server (1.6.0), a switch on top picks the shelf: manhua, books or audiobooks. A link
 * with `?kind=` (Home's rows) opens that shelf.
 */
export default function Library() {
  const { me } = useMe();
  const { prefs, update } = usePrefs();
  const params = useLocalSearchParams<{ kind?: LibraryKindPick; t?: string }>();
  const ebooks = me?.books?.ebooks ?? 0;
  const audiobooks = me?.books?.audiobooks ?? 0;
  const stamp = linkStamp(params);
  const [picked, setPicked] = useState<{ stamp?: string; kind: LibraryKindPick } | null>(null);
  const wanted = picked && (picked.stamp === stamp || !params.kind) ? picked.kind : (params.kind ?? prefs.libraryKind);
  const options = [
    { value: 'comics' as const, label: 'Manhua', testID: 'kind-comics' },
    ...(ebooks ? [{ value: 'ebook' as const, label: 'Books', icon: 'book' as const, testID: 'kind-ebook' }] : []),
    ...(audiobooks ? [{ value: 'audiobook' as const, label: 'Audiobooks', icon: 'headphones' as const, testID: 'kind-audiobook' }] : []),
  ];
  const kind = options.some((o) => o.value === wanted) ? wanted : 'comics';
  const kindSwitch =
    options.length > 1 ? (
      <Segmented
        label="What to show"
        value={kind}
        onChange={(k) => {
          setPicked({ stamp, kind: k });
          update({ libraryKind: k });
        }}
        options={options}
      />
    ) : null;
  if (kind !== 'comics') return <BookShelf key={kind} kind={kind} kindSwitch={kindSwitch} />;
  return <ComicLibrary kindSwitch={kindSwitch} />;
}

function ComicLibrary({ kindSwitch }: { kindSwitch: ReactNode }) {
  const { account } = useSession();
  const { me, adultKey } = useMe();
  const { prefs, update } = usePrefs();
  const view = prefs.libraryView;
  const setView = (patch: Partial<typeof view>) => update({ libraryView: { ...view, ...patch } });
  const setFilters = (filters: LibraryFilters) => setView({ filters });
  const [sheet, setSheet] = useState<'sort' | 'filters' | null>(null);
  const shelf = useShelf();
  const downloads = useDownloads();
  const device = useDeviceSheet();
  const grid = useShelfGrid();
  const params = useLocalSearchParams<{ q?: string; scope?: Scope; focus?: string; sort?: LibrarySort; tag?: string; t?: string }>();
  const search = useRef<ComponentRef<typeof TextInput>>(null);
  const [toast, say] = useToast();
  const barSpace = useTabBarSpace();
  // A link (Home's search, "See more") says what to show: the scope, a search, the search field focused.
  // Library stays open as a tab, so each link carries a fresh stamp `t`. What the reader picks or types
  // afterwards is kept with the stamp it was made under, so the next link wins over it again.
  const stamp = linkStamp(params);
  const [picked, setPicked] = useState<{ stamp?: string; scope: Scope } | null>(null);
  const scope: Scope | null = picked && (picked.stamp === stamp || !params.scope) ? picked.scope : (params.scope ?? null);
  const setScope = (v: Scope) => setPicked({ stamp, scope: v });
  const [typed, setTyped] = useState<{ stamp?: string; q: string } | null>(null);
  const query = typed && typed.stamp === stamp ? typed.q : (params.q ?? '');
  const setQuery = (q: string) => setTyped({ stamp, q });
  // "See more" on Home's rows: newest chapter first, nothing filtered away (kept on this device, so applied once per link)
  const wantsSort = params.sort && SORTS.some((o) => o.value === params.sort) ? params.sort : null;
  useEffect(() => {
    if (wantsSort) update({ libraryView: { sort: wantsSort, reverse: false, filters: NO_FILTERS } });
  }, [stamp, wantsSort, update]);
  // A tag on a series page: everything with that tag, nothing else filtered (the sort stays)
  const wantsTag = typeof params.tag === 'string' && params.tag ? params.tag : null;
  useEffect(() => {
    if (wantsTag) update({ libraryView: { ...view, filters: { ...NO_FILTERS, tags: [wantsTag] } } });
    // only when a link asks: `view` changes as the reader works with the Library
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, wantsTag, update]);
  const wantsFocus = !!params.focus;
  useEffect(() => {
    if (wantsFocus) search.current?.focus();
  }, [stamp, wantsFocus]);
  const [onDevice, setOnDevice] = useState(false);
  const { data, error, loading, refreshing, reload, setData } = useApi(`library-${adultKey}`, (client) => client.library('server'));
  const canAsk = !!me?.scraper;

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
  // what the filters choose from: this scope, on this device when that chip is on
  const pool = useMemo(() => {
    let list = all;
    if (shownScope === 'mine' && !offline) list = list.filter((s) => s.in_library);
    if (onDevice || offline) list = list.filter((s) => savedBySeries.has(s.id));
    return list;
  }, [all, shownScope, onDevice, offline, savedBySeries]);
  const shown = useMemo(() => applyView(pool, view, query), [pool, view, query]);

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
  const sortNow = SORTS.find((o) => o.value === view.sort) ?? SORTS[0];
  const unreadOnly = view.filters.read === 'unread';
  const filterCount = activeFilters(view.filters) - (unreadOnly ? 1 : 0);
  const askFor = (q: string) => router.push({ pathname: '/requests', params: q ? { q } : {} });

  const chips = (
    <>
      <FilterChip
        testID="unread-only"
        label="Unread only"
        active={unreadOnly}
        onPress={() => setFilters({ ...view.filters, read: unreadOnly ? 'any' : 'unread' })}
      />
      {downloads.supported ? (
        <FilterChip
          testID="on-device"
          icon="downloaded"
          label="On this device"
          active={onDevice || offline}
          onPress={() => (offline ? device.open() : setOnDevice(!onDevice))}
        />
      ) : null}
      {!offline ? <AdultChip /> : null}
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
              {canAsk ? <Button testID="ask-for-series" title="Ask for a series" icon="plus" variant="outline" size="sm" onPress={() => askFor('')} /> : null}
            </>
          ) : null
        }
      />
      {kindSwitch}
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
        <View className="flex-row items-center">
          <Button
            variant="ghost"
            size="sm"
            icon="sort-az"
            title={sortNow.label}
            testID="sort"
            onPress={() => setSheet('sort')}
            accessibilityLabel={`Sort: ${sortNow.label}`}
          />
          <IconButton
            testID="sort-direction"
            icon={view.reverse ? 'sort-up' : 'sort-down'}
            label={view.reverse ? 'Sorted the other way round' : 'Turn the order round'}
            onPress={() => setView({ reverse: !view.reverse })}
          />
        </View>
        <Button
          testID="filters"
          variant={filterCount ? 'default' : 'outline'}
          size="sm"
          icon="filter"
          title={filterCount ? `Filters, ${filterCount}` : 'Filters'}
          onPress={() => setSheet('filters')}
        />
        {grid.wide ? chips : null}
      </View>
      {!grid.wide ? <View className="flex-row flex-wrap gap-2">{chips}</View> : null}
      <ActiveFilters filters={view.filters} onChange={setFilters} />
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
            <Empty
              testID="no-match"
              symbol="sweat"
              stock="tamago"
              title="No series match"
              text={canAsk && query.trim() ? 'Try another search, turn off a filter, or ask for it.' : 'Try another search, or turn off a filter.'}>
              <View className="flex-row flex-wrap justify-center gap-2">
                {activeFilters(view.filters) ? (
                  <Button testID="no-match-clear" variant="outline" title="Clear filters" onPress={() => setFilters(NO_FILTERS)} />
                ) : null}
                {canAsk && query.trim() ? (
                  <Button testID="no-match-ask" icon="plus" title={`Ask for ${query.trim()}`} onPress={() => askFor(query.trim())} />
                ) : null}
              </View>
            </Empty>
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
        refreshControl={<Refresh refreshing={refreshing} onRefresh={() => reload(true)} />}
      />
      <SortSheet visible={sheet === 'sort'} view={view} onChange={(sort, reverse) => setView({ sort, reverse })} onClose={() => setSheet(null)} />
      <FilterSheet
        visible={sheet === 'filters'}
        filters={view.filters}
        series={pool}
        shown={shown.length}
        onChange={setFilters}
        onClose={() => setSheet(null)}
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
