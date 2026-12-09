/**
 * The Library (1.10.0): one list of everything, manhua, books and audiobooks mixed, from the reader's own
 * shelf ("My library") or everything on the server. Seals mark what is on the shelf. Only two controls:
 * Sort (five orders, ascending or descending) and Filter (which library, Unread, this device, 18+, and a
 * page each for My status, media, released, series status, type, genres, tags, staff and studios; 1.14.0),
 * all kept on this device. The search is the app's own
 * (search.tsx, from the navigation); a search a link brings shows as a chip. Offline, it shows what is saved
 * on this device.
 *
 * Links (linkStamp): `scope`, `sort` (Home's "See more"), `kind` (a media), `media` (the search's "Show all"), `tag` (a tag on a series page:
 * everything with it), `q` (a search, as a chip), `focus` (opens the search).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, type ListRenderItem, Platform, View } from 'react-native';

import { AdultChip } from '@/components/AdultSwitch';
import { host, useTabBarSpace } from '@/components/AppNav';
import { BookTile } from '@/components/books/BookTile';
import { useDeviceSheet } from '@/components/DeviceSheet';
import { ActiveFilters, FilterSheet, Group, SortSheet } from '@/components/LibraryFilters';
import { PageHeader } from '@/components/PageHeader';
import { Refresh } from '@/components/Refresh';
import { SeriesTile } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Balloon, useToast } from '@/components/ui/balloon';
import { Button } from '@/components/ui/button';
import { SealMark } from '@/components/ui/seal';
import { FilterChip } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { BookCard, SeriesCard } from '@/lib/api';
import { useDownloads } from '@/lib/downloads';
import {
  activeFilters,
  applyView,
  cardKey,
  isAscending,
  type LibraryCard,
  type LibraryFilters,
  type LibrarySort,
  type MediaKind,
  mixCards,
  NO_FILTERS,
  SORTS,
  withInLibrary,
} from '@/lib/library';
import { linkStamp } from '@/lib/links';
import { useMe } from '@/lib/me';
import { groupBySeries } from '@/lib/offline-types';
import { usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useApi } from '@/lib/useApi';
import { useShelfGrid } from '@/lib/useShelfGrid';

type Scope = 'mine' | 'server';
const KINDS: MediaKind[] = ['comics', 'ebook', 'audiobook'];

export default function Library() {
  const { account, client } = useSession();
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
  const params = useLocalSearchParams<{
    q?: string;
    scope?: Scope;
    focus?: string;
    sort?: LibrarySort;
    kind?: MediaKind;
    media?: MediaKind;
    tag?: string;
    t?: string;
  }>();
  const [toast, say] = useToast();
  const barSpace = useTabBarSpace();
  const [pendingBook, setPendingBook] = useState<number | null>(null);

  // A link says what to show; Library stays open as a tab, so each link carries a fresh stamp `t` and is
  // applied once. A search it brings is kept with its stamp, so the next link replaces it.
  const stamp = linkStamp(params);
  const [cleared, setCleared] = useState<string | undefined>(undefined);
  const query = params.q && cleared !== stamp ? params.q : '';
  // (applied once: a tab out of view runs its effects again when it comes back, 1.11.0)
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stamp || applied.current === stamp) return;
    applied.current = stamp;
    if (params.focus) {
      router.push({ pathname: '/search', params: params.q ? { q: params.q } : {} });
      return;
    }
    const patch: Partial<typeof view> = {};
    const kind = params.kind && KINDS.includes(params.kind) ? params.kind : null;
    const media = params.media && KINDS.includes(params.media) ? params.media : null;
    if (params.scope === 'mine' || params.scope === 'server') patch.scope = params.scope;
    if (params.sort && SORTS.some((o) => o.value === params.sort)) {
      // "See more" on Home's rows: newest first, nothing filtered away
      Object.assign(patch, { sort: params.sort, reverse: false, filters: { ...NO_FILTERS, media: kind ? [kind] : [] } });
    } else if (params.tag) {
      // a tag on a series page: everything with that tag, nothing else filtered (the sort stays)
      Object.assign(patch, { scope: 'server', filters: { ...NO_FILTERS, tags: [params.tag], media: kind ? [kind] : [] } });
    } else if (media) {
      // "Show all" in the search: that media, the search as a chip, nothing else filtered
      patch.filters = { ...NO_FILTERS, media: [media] };
    } else if (kind && !params.q) {
      patch.filters = { ...view.filters, media: [kind] };
    }
    if (Object.keys(patch).length) update({ libraryView: { ...view, ...patch } });
    // only when a link asks: `view` changes as the reader works with the Library
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const hasBooks = !!(me?.books?.ebooks || me?.books?.audiobooks);
  const series = useApi(`library-${adultKey}`, (c) => c.library('server'));
  const books = useApi(`books-${adultKey}-${hasBooks}`, (c) => (hasBooks ? c.books(undefined, 'server') : Promise.resolve([] as BookCard[])));
  const { data, error, loading, refreshing, setData } = series;
  const canAsk = !!me?.scraper || !!me?.chaptarr;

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

  const all = useMemo<LibraryCard[]>(() => (offline ? offlineCards : mixCards(data ?? [], books.data ?? [])), [offline, offlineCards, data, books.data]);
  const shelfCount = useMemo(() => all.filter((s) => s.in_library).length, [all]);
  const scope: Scope = offline ? 'mine' : (view.scope ?? (shelfCount > 0 ? 'mine' : 'server'));
  const onDevice = !!view.filters.onDevice || offline;
  // what the filters choose from: this library, on this device when asked
  const pool = useMemo(() => {
    let list = all;
    if (scope === 'mine' && !offline) list = list.filter((s) => s.in_library);
    if (onDevice) list = list.filter((s) => !s.book && savedBySeries.has(s.id));
    return list;
  }, [all, scope, onDevice, offline, savedBySeries]);
  // offline the cards have no dates and no reading state to sort by: A to Z
  const shown = useMemo(() => applyView(pool, offline ? { ...view, sort: 'title', reverse: false } : view, query), [pool, view, query, offline]);

  // The grid's tiles are drawn again only when their own card changes (1.11.0): the handlers they get stay
  // the same objects, and what they do is looked up when pressed.
  const act = useRef<{ series: (s: SeriesCard) => Promise<void>; book: (b: BookCard) => Promise<void> } | null>(null);
  const onToggleSeries = useCallback((s: SeriesCard) => void act.current?.series(s), []);
  const onToggleBook = useCallback((b: BookCard) => void act.current?.book(b), []);
  const renderItem = useCallback<ListRenderItem<LibraryCard>>(
    ({ item }) => {
      if (item.book) {
        return <BookTile b={item.book} width={grid.tile} even onToggleLibrary={onToggleBook} pending={pendingBook === item.id} />;
      }
      const saved = savedBySeries.get(item.id);
      return (
        <SeriesTile
          s={item}
          width={grid.tile}
          saved={saved}
          stamp={!offline}
          subtitle={offline ? `${saved} ${saved === 1 ? 'chapter' : 'chapters'} saved` : undefined}
          onToggleLibrary={offline ? undefined : onToggleSeries}
          pending={shelf.pending === item.id}
        />
      );
    },
    [grid.tile, offline, onToggleBook, onToggleSeries, pendingBook, savedBySeries, shelf.pending],
  );

  async function toggleSeries(s: SeriesCard) {
    const want = !s.in_library;
    setData((cur) => (cur ? withInLibrary(cur, s.id, want) : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? withInLibrary(cur, s.id, !want) : cur));
    else say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
  }
  const setBookIn = (id: number, want: boolean) => books.setData((cur) => (cur ? withInLibrary(cur, id, want) : cur));
  async function toggleBook(b: BookCard) {
    if (!client) return;
    const want = !b.in_library;
    setBookIn(b.id, want);
    setPendingBook(b.id);
    try {
      await client.setBookInLibrary(b.id, want);
      say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
    } catch {
      setBookIn(b.id, !want);
      say('That did not work. Try again.');
    } finally {
      setPendingBook(null);
    }
  }

  useEffect(() => {
    act.current = { series: toggleSeries, book: toggleBook };
  });

  if (loading) return <Loading />;
  if (error && !data && !offline) return <ErrorView message={error} onRetry={() => void series.reload()} />;

  const where = grid.wide ? host(account?.server) || 'the server' : 'the server';
  const line = offline
    ? `Offline, ${savedBySeries.size} series on this device`
    : scope === 'mine'
      ? `My library, ${shelfCount} of ${all.length} on ${where}`
      : `Everything on ${where}, ${all.length}`;
  const sortNow = SORTS.find((o) => o.value === view.sort) ?? SORTS[0];
  const filterCount = activeFilters(view.filters);
  const askFor = (q: string) => router.push({ pathname: '/requests', params: q ? { q } : {} });
  const reload = (pull?: boolean) => {
    void series.reload(pull);
    void books.reload(pull);
  };

  // At the top of the Filter sheet: which library; and in its Show group, what this device and this account show.
  const filterTop = !offline ? (
    <Group title="Library">
      <FilterChip testID="scope-mine" label={`My library ${shelfCount}`} active={scope === 'mine'} onPress={() => setView({ scope: 'mine' })} />
      <FilterChip testID="scope-server" label={`Everything ${all.length}`} active={scope === 'server'} onPress={() => setView({ scope: 'server' })} />
    </Group>
  ) : null;
  const filterShow = (
    <>
      {downloads.supported ? (
        <FilterChip
          testID="on-device"
          icon="downloaded"
          label="On this device"
          active={onDevice}
          onPress={() => (offline ? device.open() : setFilters({ ...view.filters, onDevice: !view.filters.onDevice }))}
        />
      ) : null}
      {!offline ? <AdultChip /> : null}
    </>
  );

  const searchChip = query ? <FilterChip testID="active-search" icon="search" label={`“${query}”`} active onPress={() => setCleared(stamp)} /> : null;

  const header = (
    <View className="gap-3 pb-4">
      <PageHeader
        title="Library"
        testID="page-title"
        description={line}
        className="pb-0"
        right={
          canAsk ? (
            <Button
              testID="ask-for-series"
              title={grid.wide ? 'Ask for something' : 'Ask'}
              icon="plus"
              variant="outline"
              size="sm"
              accessibilityLabel="Ask for a series or a book"
              onPress={() => askFor(query)}
            />
          ) : null
        }
      />
      {/* the only two controls; the filters that are on sit between them, one line that scrolls sideways */}
      <View className="flex-row items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={isAscending(view) ? 'sort-up' : 'sort-down'}
          title={`Sort, ${sortNow.label}`}
          testID="sort"
          onPress={() => setSheet('sort')}
          accessibilityLabel={`Sort: ${sortNow.label}, ${isAscending(view) ? 'ascending' : 'descending'}`}
        />
        <View className="min-w-0 flex-1">
          <ActiveFilters filters={view.filters} onChange={setFilters} before={searchChip} />
        </View>
        <Button
          testID="filters"
          variant={filterCount ? 'default' : 'outline'}
          size="sm"
          icon="filter"
          title={filterCount ? `Filter, ${filterCount}` : 'Filter'}
          onPress={() => setSheet('filters')}
        />
      </View>
      {shelf.error ? (
        <Text className="text-destructive" variant="ui">
          {shelf.error}
        </Text>
      ) : null}
    </View>
  );

  const nothingOnShelf = scope === 'mine' && shelfCount === 0 && !offline;
  const noun = hasBooks ? 'series or books' : 'series';
  return (
    <View className="flex-1 bg-background">
      <FlatList
        key={grid.cols}
        testID="library"
        className="flex-1"
        onLayout={(e) => grid.onLayout(e.nativeEvent.layout.width)}
        data={shown}
        numColumns={grid.cols}
        keyExtractor={cardKey}
        // a few screens of covers at a time, not 21 (the default): a phone has hundreds of series to scroll past
        initialNumToRender={4}
        maxToRenderPerBatch={3}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: barSpace + 40 }}
        columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
        ListHeaderComponent={header}
        ListEmptyComponent={
          nothingOnShelf ? (
            <Empty
              testID="library-empty"
              title="Nothing on your shelf yet"
              text={`Add ${noun} from everything on your server. Your shelf keeps them apart from the rest.`}>
              <Button testID="empty-browse" title="Show everything" onPress={() => setView({ scope: 'server' })} />
            </Empty>
          ) : all.length === 0 ? (
            <Empty title="Nothing on the server yet" text="Series show up here once ManhuaScraper has downloaded chapters of them." />
          ) : view.sort === 'recent' && !query.trim() && !pool.some((s) => s.last_read_at) ? (
            // Last read lists only what was read (1.14.0)
            <Empty testID="nothing-read" title="Nothing read yet" text="Last read lists only what you have opened. Another order shows everything.">
              <Button testID="nothing-read-sort" title="Sort A to Z" onPress={() => setView({ sort: 'title', reverse: false })} />
            </Empty>
          ) : (
            <Empty
              testID="no-match"
              symbol="sweat"
              stock="tamago"
              title={`No ${noun} match`}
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
        renderItem={renderItem}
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
        top={filterTop}
        show={filterShow}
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
