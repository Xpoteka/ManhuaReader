/**
 * The Library (1.10.0): one list of everything, manhua, books and audiobooks mixed, from the reader's own
 * shelf ("My library") or everything on the server. Seals mark what is on the shelf. Only two controls:
 * Sort (five orders, ascending or descending) and Filter (which library, Unread, this device, 18+, and a
 * page each for My status, media, released, series status, type, genres, tags, staff and studios; 1.14.0),
 * all kept on this device. Offline, it shows what is saved on this device.
 *
 * The app's search is here too (1.15.0; before, a page of its own): it narrows this list, together with the
 * filters and in the order of the sort. On phones the field comes out at the bottom, in the tab bar's place,
 * when the navigation's search is pressed; on wide screens it is in the header. On phones the filters that
 * are on no longer show as chips on the screen (no room): the Filter button counts them, the sheet says which.
 *
 * Links (linkStamp): `scope`, `kind` (a media), `tag` (a tag on a series page: everything with it), `q` (a
 * search), `focus` (the search field, ready to type in). (Home's "See more" has pages of its own since 1.17.0.)
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, KeyboardAvoidingView, type ListRenderItem, Platform, useWindowDimensions, View } from 'react-native';

import { AdultChip } from '@/domains/account/components/AdultSwitch';
import { host, useTabBarSpace } from '@/domains/shell/components/AppNav';
import { BookTile } from '@/domains/books/components/BookTile';
import { useDeviceSheet } from '@/domains/reader/components/DeviceSheet';
import { ActiveFilters, FilterSheet, Group, SortSheet } from '@/domains/library/components/LibraryFilters';
import { SearchBar, SearchField, type SearchInput } from '@/domains/library/components/LibrarySearch';
import { PageHeader } from '@/shared/ui/organisms/PageHeader';
import { PeopleStrip } from '@/domains/people/components/People';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { SeriesTile } from '@/domains/series/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { Button } from '@/shared/ui/molecules/button';
import { SealMark } from '@/shared/ui/atoms/seal';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { BookCard } from '@/domains/books/model/types';
import type { SearchResult } from '@/domains/library/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { useDownloadsIndex } from '@/domains/reader/hooks/downloads';
import {
  activeFilters,
  applyView,
  cardKey,
  isAscending,
  type LibraryCard,
  type LibraryFilters,
  type MediaKind,
  mixCards,
  NO_FILTERS,
  SORTS,
  withInLibrary,
} from '@/domains/library/model/library';
import { linkStamp } from '@/domains/library/model/links';
import { useMe } from '@/shared/session/me';
import { groupBySeries } from '@/domains/reader/model/offline-types';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { setSearchBarOpen } from '@/domains/library/hooks/searchBar';
import { useSession } from '@/shared/session/session';
import { useShelf } from '@/domains/library/hooks/shelf';
import { useApi } from '@/shared/api/useApi';
import { useShelfGrid } from '@/domains/library/hooks/useShelfGrid';
import { t, tn } from '@/shared/i18n/i18n';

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
  const downloads = useDownloadsIndex();
  const device = useDeviceSheet();
  const grid = useShelfGrid();
  const { width: screen } = useWindowDimensions();
  const params = useLocalSearchParams<{
    q?: string;
    scope?: Scope;
    focus?: string;
    kind?: MediaKind;
    tag?: string;
    t?: string;
  }>();
  const [toast, say] = useToast();
  const barSpace = useTabBarSpace();
  const [pendingBook, setPendingBook] = useState<number | null>(null);

  // The search (1.15.0): what the field holds. The list follows when the phone has a moment (`query`), so
  // the field answers each key at once. `searchOut`: on phones the field is out, in the tab bar's place.
  const [text, setText] = useState('');
  const [searchOut, setSearchOut] = useState(false);
  const query = useDeferredValue(text.trim());
  const field = useRef<SearchInput>(null);

  // A link says what to show; Library stays open as a tab, so each link carries a fresh stamp `t` and is
  // applied once. Its search takes the place of the one that was there; the navigation's search (`focus`
  // alone) keeps the field as it is.
  const stamp = linkStamp(params);
  const [linked, setLinked] = useState<string | undefined>(undefined);
  if (stamp !== linked) {
    setLinked(stamp);
    if (stamp) {
      const next = params.focus && params.q === undefined ? text : (params.q ?? '');
      setText(next);
      setSearchOut(!!params.focus || !!next.trim());
    }
  }
  // (applied once: a tab out of view runs its effects again when it comes back, 1.11.0)
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stamp || applied.current === stamp) return;
    applied.current = stamp;
    const patch: Partial<typeof view> = {};
    const kind = params.kind && KINDS.includes(params.kind) ? params.kind : null;
    if (params.scope === 'mine' || params.scope === 'server') patch.scope = params.scope;
    if (params.tag) {
      // a tag on a series page: everything with that tag, nothing else filtered (the sort stays)
      Object.assign(patch, { scope: 'server', filters: { ...NO_FILTERS, tags: [params.tag], media: kind ? [kind] : [] } });
    } else if (kind && !params.q) {
      patch.filters = { ...view.filters, media: [kind] };
    }
    if (Object.keys(patch).length) update({ libraryView: { ...view, ...patch } });
    // only when a link asks: `view` changes as the reader works with the Library
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  // The server also finds series by other titles, people and tags: asked a moment after typing stops.
  const [server, setServer] = useState<{ q: string; result: SearchResult } | null>(null);
  useEffect(() => {
    if (!client || query.length < 2) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      client
        .search(query, ctl.signal)
        .then((result) => setServer({ q: query, result }))
        .catch(() => {}); // offline, or an older server without a search: titles still work
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [client, query]);
  const extra = server && server.q === query ? server.result : null;
  const found = useMemo(() => (extra ? new Set(extra.series.map((s) => s.id)) : undefined), [extra]);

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
  const shownView = useMemo(() => (offline ? { ...view, sort: 'title' as const, reverse: false } : view), [view, offline]);
  // the search, the filters and the sort, all three at once
  const shown = useMemo(() => applyView(pool, shownView, query, undefined, found), [pool, shownView, query, found]);
  // a search in My library: how many more the same search and filters find in the rest of the server
  const outside = useMemo(() => {
    if (!query || scope !== 'mine' || offline) return 0;
    const rest = all.filter((s) => !s.in_library && (!onDevice || (!s.book && savedBySeries.has(s.id))));
    return applyView(rest, shownView, query, undefined, found).length;
  }, [all, scope, offline, onDevice, savedBySeries, shownView, query, found]);

  // Phones: the search field is a bar in the tab bar's place, out while there is a search (or one is asked
  // for); the tab bar steps aside (AppNav). Wide screens have the field in the header.
  const searchBar = !grid.wide && (searchOut || !!text);
  // (only while the list is up: the loading and "no answer" screens have no bar, and must keep the tab bar)
  const barUp = searchBar && !loading && !(error && !data && !offline);
  useLayoutEffect(() => {
    setSearchBarOpen(barUp);
    return () => setSearchBarOpen(false);
  }, [barUp]);
  const closeSearch = useCallback(() => {
    field.current?.blur();
    setText('');
    setSearchOut(false);
  }, []);
  const dropKeyboard = useCallback(() => field.current?.blur(), []);
  // Leaving the Library with the field out but nothing in it ends the search, so the tab bar is there on the way back
  const typed = useRef(text);
  useEffect(() => {
    typed.current = text;
  }, [text]);
  useFocusEffect(
    useCallback(
      () => () => {
        if (!typed.current.trim()) setSearchOut(false);
      },
      [],
    ),
  );
  // Android's back button closes the search first
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android' || !barUp) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        closeSearch();
        return true;
      });
      return () => sub.remove();
    }, [barUp, closeSearch]),
  );
  // A link that asks for the field (the navigation's search, Home's): put the cursor in it, once it is drawn
  // (the Library may still be loading). Once per link: a tab out of view runs its effects again.
  const focused = useRef<string | undefined>(undefined);
  const ready = !series.loading;
  useEffect(() => {
    if (!stamp || !params.focus || focused.current === stamp || !field.current) return;
    focused.current = stamp;
    field.current.focus();
  }, [stamp, params.focus, ready, searchBar]);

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
          subtitle={offline ? tn('{n} chapters saved', saved ?? 0) : undefined}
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
    else say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
  }
  const setBookIn = (id: number, want: boolean) => books.setData((cur) => (cur ? withInLibrary(cur, id, want) : cur));
  async function toggleBook(b: BookCard) {
    if (!client) return;
    const want = !b.in_library;
    setBookIn(b.id, want);
    setPendingBook(b.id);
    try {
      await client.setBookInLibrary(b.id, want);
      say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
    } catch {
      setBookIn(b.id, !want);
      say(t('That did not work. Try again.'));
    } finally {
      setPendingBook(null);
    }
  }

  useEffect(() => {
    act.current = { series: toggleSeries, book: toggleBook };
  });

  if (loading) return <Loading />;
  if (error && !data && !offline) return <ErrorView message={error} onRetry={() => void series.reload()} />;

  const where = grid.wide ? host(account?.server) || t('the server') : t('the server');
  const line = offline
    ? tn('Offline, {n} series on this device', savedBySeries.size)
    : query
      ? scope === 'mine'
        ? tn('“{query}” in My library, {n} found', shown.length, { query })
        : tn('“{query}” in Everything on {where}, {n} found', shown.length, { query, where })
      : scope === 'mine'
        ? t('My library, {shelfCount} of {n} on {where}', { shelfCount, n: all.length, where })
        : t('Everything on {where}, {n}', { where, n: all.length });
  const sortNow = SORTS.find((o) => o.value === view.sort) ?? SORTS[0];
  const filterCount = activeFilters(view.filters);
  const askFor = (q: string) => router.push({ pathname: '/requests', params: q ? { q } : {} });
  const reload = (pull?: boolean) => {
    void series.reload(pull);
    void books.reload(pull);
  };

  // At the top of the Filter sheet: which library; and in its Show group, what this device and this account show.
  const filterTop = !offline ? (
    <Group title={t('Library')}>
      <FilterChip testID="scope-mine" label={t('My library {shelfCount}', { shelfCount })} active={scope === 'mine'} onPress={() => setView({ scope: 'mine' })} />
      <FilterChip testID="scope-server" label={t('Everything {n}', { n: all.length })} active={scope === 'server'} onPress={() => setView({ scope: 'server' })} />
    </Group>
  ) : null;
  const filterShow = (
    <>
      {downloads.supported ? (
        <FilterChip
          testID="on-device"
          icon="downloaded"
          label={t('On this device')}
          active={onDevice}
          onPress={() => (offline ? device.open() : setFilters({ ...view.filters, onDevice: !view.filters.onDevice }))}
        />
      ) : null}
      {!offline ? <AdultChip /> : null}
    </>
  );

  // the header's right side on wide screens: the search field, and Ask with its words where there is room
  const roomy = screen >= 1100;
  const people = extra?.people ?? [];

  const header = (
    <View className="gap-3 pb-4">
      <PageHeader
        title={t('Library')}
        testID="page-title"
        description={line}
        className="pb-0"
        right={
          grid.wide || canAsk ? (
            <>
              {grid.wide ? <SearchField ref={field} value={text} onChangeText={setText} width={roomy ? 300 : 220} /> : null}
              {canAsk ? (
                <Button
                  testID="ask-for-series"
                  title={grid.wide && roomy ? t('Ask for something') : t('Ask')}
                  icon="plus"
                  variant="outline"
                  size={grid.wide ? 'default' : 'sm'}
                  accessibilityLabel={t('Ask for a series or a book')}
                  onPress={() => askFor(query)}
                />
              ) : null}
            </>
          ) : null
        }
      />
      {/* the only two controls. Wide screens: the filters that are on sit between them, one line that scrolls
          sideways. Phones have no room for that (1.15.0): the Filter button counts them, its sheet says which. */}
      <View className="flex-row items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={isAscending(view) ? 'sort-up' : 'sort-down'}
          title={t('Sort, {label}', { label: sortNow.label })}
          testID="sort"
          onPress={() => setSheet('sort')}
          accessibilityLabel={isAscending(view) ? t('Sort: {label}, ascending', { label: sortNow.label }) : t('Sort: {label}, descending', { label: sortNow.label })}
        />
        <View className="min-w-0 flex-1">{grid.wide ? <ActiveFilters filters={view.filters} onChange={setFilters} /> : null}</View>
        <Button
          testID="filters"
          variant={filterCount ? 'default' : 'outline'}
          size="sm"
          icon="filter"
          title={filterCount ? t('Filter, {filterCount}', { filterCount }) : t('Filter')}
          onPress={() => setSheet('filters')}
        />
      </View>
      {outside > 0 && shown.length > 0 ? (
        <Button
          testID="search-everything"
          variant="link"
          size="sm"
          className="self-start"
          title={tn('{n} more outside My library', outside)}
          onPress={() => setView({ scope: 'server' })}
        />
      ) : null}
      {query && people.length ? <PeopleStrip people={people} total={extra?.people_total ?? people.length} query={query} /> : null}
      {shelf.error ? (
        <Text className="text-destructive" variant="ui">
          {shelf.error}
        </Text>
      ) : null}
    </View>
  );

  const nothingOnShelf = scope === 'mine' && shelfCount === 0 && !offline;
    // what the list leaves free at its end: the floating tab bar, or nothing while the search bar is there
  const under = searchBar ? 0 : barSpace;
  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === 'web' ? undefined : 'padding'} enabled={searchBar}>
      <View className="flex-1">
        <PullToRefresh refreshing={refreshing} onRefresh={() => reload(true)}>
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
            keyboardShouldPersistTaps="handled"
            // In a browser "on-drag" means any scroll at all, also the one the list makes by itself when the search
            // bar comes out near its end, which took the cursor straight out of the field: there, a finger moving does it.
            keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
            onTouchMove={Platform.OS === 'web' ? dropKeyboard : undefined}
            contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: under + 40 }}
            columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
            ListHeaderComponent={header}
            ListEmptyComponent={
              nothingOnShelf ? (
                <Empty
                  testID="library-empty"
                  title={t('Nothing on your shelf yet')}
                  text={hasBooks ? t('Add series or books from everything on your server. Your shelf keeps them apart from the rest.') : t('Add series from everything on your server. Your shelf keeps them apart from the rest.')}>
                  <Button testID="empty-browse" title={t('Show everything')} onPress={() => setView({ scope: 'server' })} />
                </Empty>
              ) : all.length === 0 ? (
                <Empty title={t('Nothing on the server yet')} text={t('Series show up here once ManhuaScraper has downloaded chapters of them.')} />
              ) : view.sort === 'recent' && !query.trim() && !pool.some((s) => s.last_read_at) ? (
                // Last read lists only what was read (1.14.0)
                <Empty testID="nothing-read" title={t('Nothing read yet')} text={t('Last read lists only what you have opened. Another order shows everything.')}>
                  <Button testID="nothing-read-sort" title={t('Sort A to Z')} onPress={() => setView({ sort: 'title', reverse: false })} />
                </Empty>
              ) : (
                <Empty
                  testID="no-match"
                  symbol="sweat"
                  stock="tamago"
                  title={hasBooks ? t('No series or books match') : t('No series match')}
                  text={
                    outside > 0
                      ? tn('Nothing in My library. The rest of the server has {n}.', outside)
                      : canAsk && query.trim()
                        ? t('Try another search, turn off a filter, or ask for it.')
                        : t('Try another search, or turn off a filter.')
                  }>
                  <View className="flex-row flex-wrap justify-center gap-2">
                    {outside > 0 ? (
                      <Button testID="search-everything" icon="server" title={tn('Show {n} from everything', outside)} onPress={() => setView({ scope: 'server' })} />
                    ) : null}
                    {activeFilters(view.filters) ? (
                      <Button testID="no-match-clear" variant="outline" title={t('Clear filters')} onPress={() => setFilters(NO_FILTERS)} />
                    ) : null}
                    {canAsk && query.trim() ? (
                      <Button testID="no-match-ask" icon="plus" title={t('Ask for {query}', { query: query.trim() })} onPress={() => askFor(query.trim())} />
                    ) : null}
                  </View>
                </Empty>
              )
            }
            renderItem={renderItem}
          />
        </PullToRefresh>
        {toast && !offline ? (
          <View className="absolute left-4 right-4 items-start" style={{ bottom: under + 16 }} pointerEvents="none">
            <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="library-toast">
              {toast}
            </Balloon>
          </View>
        ) : null}
        {offline ? (
          <View className="absolute left-4 right-4 items-start" style={{ bottom: under + 16 }} pointerEvents="none">
            <Balloon toast symbol="asleep" testID="offline-balloon">{t('You are offline. Showing what is on this device.')}</Balloon>
          </View>
        ) : null}
      </View>
      {searchBar ? (
        <SearchBar
          ref={field}
          value={text}
          onChangeText={setText}
          onClose={closeSearch}
          placeholder={hasBooks ? t('Search titles, authors, people') : t('Search titles, people, tags')}
        />
      ) : null}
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
    </KeyboardAvoidingView>
  );
}
