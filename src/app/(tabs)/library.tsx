/**
 * The Library (1.10.0): one list of everything, manhua, books and audiobooks mixed, from the reader's own
 * shelf ("My library"), everything on the server, or whatever they started, on the shelf or not (1.45.0). Seals mark what is on the shelf. Only two controls:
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
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, type ListRenderItem, Platform, useWindowDimensions, View } from 'react-native';

import { AdultChip } from '@/domains/account/components/AdultSwitch';
import { host, useTabBarSpace } from '@/domains/shell/components/AppNav';
import { BookTile } from '@/domains/books/components/BookTile';
import { useDeviceSheet } from '@/domains/reader/components/DeviceSheet';
import { FilterSheet, Group } from '@/domains/library/components/LibraryFilters';
import { ActiveFilters } from '@/domains/library/components/ActiveFilters';
import { SortSheet } from '@/domains/library/components/SortSheet';
import { SearchBar, SearchField, useSearchBarKeyboardOffset, useSearchBarSpace } from '@/domains/library/components/LibrarySearch';
import { PageHeader } from '@/shared/ui/organisms/PageHeader';
import { PeopleStrip } from '@/domains/people/components/People';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { SeriesTile } from '@/domains/series/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { Button } from '@/shared/ui/molecules/button';
import { SealMark } from '@/shared/ui/atoms/seal';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { useDownloadsIndex } from '@/domains/reader/hooks/downloads';
import {
  activeFilters,
  cardKey,
  isAscending,
  type LibraryCard,
  type LibraryFilters,
  NO_FILTERS,
  removalQuestion,
  SORTS,
  viewFor,
  withInLibrary,
} from '@/domains/library/model/library';
import { useMe } from '@/shared/session/me';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';
import { askSeriesRemoval } from '@/domains/library/services/removal';
import { useShelf } from '@/domains/library/hooks/shelf';
import { fetchPicturesAhead } from '@/shared/lib/aheadPictures';
import { useShelfGrid } from '@/domains/library/hooks/useShelfGrid';
import { type LibraryParams, useLibrarySearch, useLibrarySearchBar } from '@/domains/library/hooks/useLibrarySearch';
import { useLibraryCards } from '@/domains/library/hooks/useLibraryCards';
import { num, t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** Rows of covers fetched ahead of the last one in sight. */
const ROWS_AHEAD = 12;

export default function Library() {
  useLanguageStamp(); // its texts follow the language
  const { account, client } = useSession();
  const { me, adultKey } = useMe();
  const { prefs, update } = usePrefs();
  const showsAdult = !!me?.show_adult;
  const view = useMemo(() => viewFor(prefs.libraryView, showsAdult), [prefs.libraryView, showsAdult]);
  const setView = (patch: Partial<typeof view>) => update({ libraryView: { ...view, ...patch } });
  const setFilters = (filters: LibraryFilters) => setView({ filters });
  const [sheet, setSheet] = useState<'sort' | 'filters' | null>(null);
  const shelf = useShelf();
  const downloads = useDownloadsIndex();
  const device = useDeviceSheet();
  const grid = useShelfGrid();
  const { width: screen } = useWindowDimensions();
  const params = useLocalSearchParams<LibraryParams>();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const barSpace = useTabBarSpace();
  const searchSpace = useSearchBarSpace();
  const keyboardOffset = useSearchBarKeyboardOffset();
  const [pendingBook, setPendingBook] = useState<number | null>(null);

  const { text, setText, query, searchOut, setSearchOut, field, stamp, extra, found, answered } = useLibrarySearch({
    params,
    view,
    setLibraryView: (libraryView) => update({ libraryView }),
    client,
  });

  const { total, unfiltered, series, books, hasBooks, savedBySeries, offline, all, shelfCount, startedCount, scope, onDevice, pool, shown, shownView, outside } = useLibraryCards({
    view,
    query,
    found,
    me,
    adultKey,
    downloads,
  });
  const { data, error, loading, refreshing, setData } = series;
  const canAsk = !!me?.scraper || !!me?.chaptarr;

  const { searchBar, closeSearch, dropKeyboard } = useLibrarySearchBar({
    wide: grid.wide,
    text,
    setText,
    searchOut,
    setSearchOut,
    field,
    listShown: !loading && !(error && !data && !offline),
    stamp,
    focus: params.focus,
    ready: !series.loading,
  });

  // the covers after the last row in sight, before a quick flick gets there (1.46.0)
  const ahead = useRef<(last: number) => void>(() => {});
  useEffect(() => {
    ahead.current = (last) =>
      fetchPicturesAhead(
        client,
        shown.slice(last + 1, last + 1 + grid.cols * ROWS_AHEAD).map((s) => (s.book ? s.book.cover : s.poster || `/api/series/${s.id}/cover`)),
        grid.tile,
      );
  });
  const [onVisible] = useState(() => ({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    const last = viewableItems[viewableItems.length - 1]?.index;
    if (last !== null && last !== undefined) ahead.current(last);
  });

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
          mark={hasBooks}
          width={grid.tile}
          saved={saved}
          stamp={!offline}
          subtitle={offline ? tn('{n} chapters saved', saved ?? 0) : undefined}
          onToggleLibrary={offline ? undefined : onToggleSeries}
          pending={shelf.pending === item.id}
        />
      );
    },
    [grid.tile, hasBooks, offline, onToggleBook, onToggleSeries, pendingBook, savedBySeries, shelf.pending],
  );

  async function toggleSeries(s: SeriesCard) {
    const want = !s.in_library;
    if (!want && !(await askSeriesRemoval(client, ask, s))) return;
    setData((cur) => (cur ? withInLibrary(cur, s.id, want) : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? withInLibrary(cur, s.id, !want) : cur));
    else say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
  }
  const setBookIn = (id: number, want: boolean) => books.setData((cur) => (cur ? withInLibrary(cur, id, want) : cur));
  async function toggleBook(b: BookCard) {
    if (!client) return;
    const want = !b.in_library;
    if (!want && !(await ask(removalQuestion(b.title, 'book')))) return;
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
  const filterCount = activeFilters(shownView.filters);
  const counts = { shown: num(shown.length), n: num(total) };
  const partLine =
    scope === 'mine' ? t('{shown} of {n} in My library', counts) : scope === 'started' ? t('{shown} of {n} you started', counts) : t('{shown} of {n} on {where}', { ...counts, where });
  // with a filter on (or an order that lists only a part) the line says how many are left of how many
  const part = !offline && !query && (filterCount > 0 || shown.length < total);
  const line = offline
    ? tn('Offline, {n} series on this device', savedBySeries.size)
    : query
      ? scope === 'mine'
        ? tn('“{query}” in My library, {n} found', shown.length, { query })
        : scope === 'started'
          ? tn('“{query}” in what you started, {n} found', shown.length, { query })
          : tn('“{query}” in Everything on {where}, {n} found', shown.length, { query, where })
      : part
        ? partLine
        : scope === 'mine'
          ? t('My library, {shelfCount} of {n} on {where}', { shelfCount: num(shelfCount), n: num(all.length), where })
          : scope === 'started'
            ? t('What you started, {startedCount} of {n} on {where}', { startedCount: num(startedCount), n: num(all.length), where })
            : t('Everything on {where}, {n}', { where, n: num(all.length) });
  const sortNow = SORTS.find((o) => o.value === view.sort) ?? SORTS[0];
  const showUnfiltered = () => setView({ filters: NO_FILTERS, ...(unfiltered?.everywhere ? { scope: 'server' } : {}) });
  // to ask for something, the server must really not have it: nothing here, outside My library or behind a filter
  const lacking = answered && !!query && shown.length === 0 && outside === 0 && !unfiltered;
  const askFor = (q: string) => router.push({ pathname: '/requests', params: q ? { q } : {} });
  const reload = (pull?: boolean) => {
    void series.reload(pull);
    void books.reload(pull);
  };

  // At the top of the Filter sheet: which library; and in its Show group, what this device and this account show.
  const filterTop = !offline ? (
    <Group title={t('Library')}>
      <FilterChip testID="scope-mine" label={t('My library {shelfCount}', { shelfCount: num(shelfCount) })} active={scope === 'mine'} onPress={() => setView({ scope: 'mine' })} />
      <FilterChip testID="scope-server" label={t('Everything {n}', { n: num(all.length) })} active={scope === 'server'} onPress={() => setView({ scope: 'server' })} />
      <FilterChip testID="scope-started" label={t('Started {startedCount}', { startedCount: num(startedCount) })} active={scope === 'started'} onPress={() => setView({ scope: 'started' })} />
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
      {!offline && showsAdult ? (
        <FilterChip
          testID="filter-adult-only"
          label={t('Only 18+')}
          active={!!view.filters.adultOnly}
          onPress={() => setFilters({ ...view.filters, adultOnly: !view.filters.adultOnly })}
        />
      ) : null}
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
      {unfiltered && shown.length > 0 ? (
        <Button
          testID="search-unfiltered"
          variant="link"
          size="sm"
          icon="filter"
          className="self-start"
          title={tn('{n} found without filters', unfiltered.count)}
          onPress={showUnfiltered}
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
  // what the list leaves free at its end: the floating tab bar, or the search field in its place
  const under = searchBar ? searchSpace : barSpace;
  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === 'web' ? undefined : 'padding'} keyboardVerticalOffset={keyboardOffset} enabled={searchBar}>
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
            onViewableItemsChanged={onVisible}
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
              ) : scope === 'started' && startedCount === 0 ? (
                <Empty testID="nothing-started" title={t('Nothing started yet')} text={t('Whatever you begin to read shows up here, in your library or not.')}>
                  <Button testID="nothing-started-browse" title={t('Show everything')} onPress={() => setView({ scope: 'server' })} />
                </Empty>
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
                      : unfiltered
                        ? t('Your filters hide what this search finds.')
                        : canAsk && lacking
                          ? t('Try another search, or ask for it.')
                          : filterCount
                            ? t('Try another search, or turn off a filter.')
                            : t('Try another search.')
                  }>
                  <View className="flex-row flex-wrap justify-center gap-2">
                    {outside > 0 ? (
                      <Button testID="search-everything" icon="server" title={tn('Show {n} from everything', outside)} onPress={() => setView({ scope: 'server' })} />
                    ) : null}
                    {unfiltered ? (
                      <Button testID="search-unfiltered" icon="filter" title={tn('{n} found without filters', unfiltered.count)} onPress={showUnfiltered} />
                    ) : activeFilters(view.filters) ? (
                      <Button testID="no-match-clear" variant="outline" title={t('Clear filters')} onPress={() => setFilters(NO_FILTERS)} />
                    ) : null}
                    {canAsk && lacking ? (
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
        {/* over the list, which runs on under it (1.42.0; before, a band of its own below) */}
        {searchBar ? (
          <SearchBar
            ref={field}
            value={text}
            onChangeText={setText}
            onClose={closeSearch}
            placeholder={hasBooks ? t('Search titles, authors, people') : t('Search titles, people, tags')}
          />
        ) : null}
      </View>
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
      {dialog}
    </KeyboardAvoidingView>
  );
}
