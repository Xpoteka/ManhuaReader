/**
 * "See more" from a row on Home: the row in full on a page of its own, as a shelf of covers with their Seals.
 * Back returns to Home. Since 1.17.0 every row has one (Just released, New on the server and the book rows
 * opened the Library before), so a page can hold series, books, or both.
 *
 * It reads the same lists as the Library (the same keys in cache.ts): it opens on what is already loaded, and
 * a Seal pressed here shows in the Library too.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, View, type ListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ClockStrip } from '@/domains/shell/components/ClockStrip';
import { BookTile } from '@/domains/books/components/BookTile';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { SeriesTile } from '@/domains/series/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { IconButton } from '@/shared/ui/molecules/button';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Text } from '@/shared/ui/atoms/text';
import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { arrivedLine, moreList, releasedLine } from '@/domains/home/model/home';
import { cardKey, removalQuestion, withInLibrary, type LibraryCard } from '@/domains/library/model/library';
import { MORE_KINDS, type MoreKind } from '@/domains/library/model/links';
import { useMe } from '@/shared/session/me';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { useSession } from '@/shared/session/session';
import { askSeriesRemoval } from '@/domains/library/services/removal';
import { useShelf } from '@/domains/library/hooks/shelf';
import { useShelfGrid } from '@/domains/library/hooks/useShelfGrid';
import { libraryKey, loadLibrary } from '@/domains/library/services/loadLibrary';
import { useApi } from '@/shared/api/useApi';
import { N_, t, translatedMap } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** `needs`: which lists the page is made of. `when`: what is new about a cover, under it (the pages in order of time). */
const KINDS: Record<MoreKind, { title: string; line: string; needs: ('series' | 'books')[]; when?: (c: LibraryCard) => string }> = translatedMap({
  'just-released': { title: N_('Just released'), line: N_('Came out in the last three months, the latest first'), needs: ['series', 'books'], when: releasedLine },
  'new-on-server': { title: N_('New on the server'), line: N_('By the day a title was added, the latest first'), needs: ['series', 'books'], when: arrivedLine },
  discover: { title: N_('Discover manhua'), line: N_('Picked for you from what you read lately and most, and the time of year'), needs: ['series'] },
  'discover-books': { title: N_('Discover books'), line: N_('Not started yet, picked for you from what you read'), needs: ['books'] },
  'discover-audiobooks': { title: N_('Discover audiobooks'), line: N_('Not started yet, picked for you from what you read and hear'), needs: ['books'] },
  'short-reads': { title: N_('Short reads'), line: N_('Under 10 chapters, not started yet'), needs: ['series'] },
  'read-again': { title: N_('Read again'), line: N_('Finished on your shelf, the latest first'), needs: ['series'] },
}, ['title', 'line']);

const NO_SERIES: SeriesCard[] = [];
const NO_BOOKS: BookCard[] = [];

export default function More() {
  const language = useLanguageStamp(); // texts made in a useMemo follow it
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const params = useLocalSearchParams<{ kind: string }>();
  const kind: MoreKind = (MORE_KINDS as readonly string[]).includes(params.kind) ? (params.kind as MoreKind) : 'discover';
  const { title, line, needs, when } = KINDS[kind];
  const grid = useShelfGrid(12, false);
  const shelf = useShelf();
  const { client } = useSession();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const [pendingBook, setPendingBook] = useState<number | null>(null);
  const { me, adultKey } = useMe();
  const hasBooks = !!(me?.books?.ebooks || me?.books?.audiobooks);
  const wantSeries = needs.includes('series');
  const wantBooks = needs.includes('books') && hasBooks;
  // the Library's own lists under the Library's own keys; a list the page isn't made of is not asked for
  // (under a key of its own: never an empty list where the Library looks)
  const series = useApi(wantSeries ? libraryKey(adultKey) : 'more-no-series', (c) => (wantSeries ? loadLibrary(c, libraryKey(adultKey)) : Promise.resolve(NO_SERIES)));
  const books = useApi(wantBooks ? `books-${adultKey}-${hasBooks}` : 'more-no-books', (c) =>
    wantBooks ? c.books(undefined, 'server') : Promise.resolve(NO_BOOKS),
  );
  // Discover's pages (1.23.0): the server's picks for this reader, more of them, each with why; an older
  // server leaves them null and the page picks as before
  const isDiscover = kind === 'discover' || kind === 'discover-books' || kind === 'discover-audiobooks';
  const forYou = useApi(isDiscover ? `for-you-more-${adultKey}` : 'more-no-picks', (c) =>
    isDiscover ? c.forYou(300).catch(() => null) : Promise.resolve(null),
  );
  const picks = isDiscover ? forYou.data : null;
  const reasons = useMemo(() => {
    const m = new Map<string, string>();
    if (picks) {
      for (const p of picks.series) m.set(`s${p.id}`, p.reason);
      for (const p of [...picks.ebooks, ...picks.audiobooks]) m.set(`b${p.id}`, p.reason);
    }
    return m;
  }, [picks]);
  const why = useCallback((c: LibraryCard) => reasons.get(c.book ? `b${c.book.id}` : `s${c.id}`) || undefined, [reasons]);
  const seriesData = wantSeries ? series.data : NO_SERIES;
  const booksData = wantBooks ? books.data : NO_BOOKS;
  const list = useMemo(() => (language && seriesData && booksData ? moreList(kind, seriesData, booksData, picks) : []), [seriesData, booksData, kind, picks, language]);
  const subtitle = when ?? (picks ? why : undefined);
  // among series a book's cover is 2:3 like theirs; a page of audiobooks alone keeps them square
  const mixed = needs.length > 1;

  // The tiles are drawn again only when their own card changes: the handlers stay the same objects.
  const act = useRef<{ series: (s: SeriesCard) => Promise<void>; book: (b: BookCard) => Promise<void> } | null>(null);
  const onToggleSeries = useCallback((s: SeriesCard) => void act.current?.series(s), []);
  const onToggleBook = useCallback((b: BookCard) => void act.current?.book(b), []);
  const renderItem = useCallback<ListRenderItem<LibraryCard>>(
    ({ item }) =>
      item.book ? (
        <BookTile b={item.book} width={grid.tile} even={mixed} subtitle={subtitle?.(item)} onToggleLibrary={onToggleBook} pending={pendingBook === item.id} />
      ) : (
        <SeriesTile s={item} mark={hasBooks} width={grid.tile} subtitle={subtitle?.(item)} onToggleLibrary={onToggleSeries} pending={shelf.pending === item.id} />
      ),
    [hasBooks, grid.tile, mixed, subtitle, onToggleBook, onToggleSeries, pendingBook, shelf.pending],
  );

  async function toggleSeries(s: SeriesCard) {
    const want = !s.in_library;
    if (!want && !(await askSeriesRemoval(client, ask, s))) return;
    const set = (v: boolean) => series.setData((cur) => (cur ? withInLibrary(cur, s.id, v) : cur));
    set(want);
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) set(!want);
    else say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
  }
  async function toggleBook(b: BookCard) {
    if (!client) return;
    const want = !b.in_library;
    if (!want && !(await ask(removalQuestion(b.title, 'book')))) return;
    const set = (v: boolean) => books.setData((cur) => (cur ? withInLibrary(cur, b.id, v) : cur));
    set(want);
    setPendingBook(b.id);
    try {
      await client.setBookInLibrary(b.id, want);
      say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
    } catch {
      set(!want);
      say(t('That did not work. Try again.'));
    } finally {
      setPendingBook(null);
    }
  }
  useEffect(() => {
    act.current = { series: toggleSeries, book: toggleBook };
  });

  const loading = (wantSeries && series.loading) || (wantBooks && books.loading) || (isDiscover && forYou.loading);
  // books never stop a page of series from opening
  const error = wantSeries ? (series.data ? null : series.error) : books.data ? null : books.error;
  const reload = (pull?: boolean) => {
    if (wantSeries) void series.reload(pull);
    if (wantBooks) void books.reload(pull);
    if (isDiscover) void forYou.reload(pull);
  };
  if (loading) return <Loading />;
  if (error) return <ErrorView message={error} onRetry={() => reload()} />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View className="flex-1 bg-background">
      <PullToRefresh refreshing={series.refreshing || books.refreshing} onRefresh={() => reload(true)}>
        <FlatList
          key={grid.cols}
          testID={`more-${kind}`}
          className="flex-1"
          onLayout={(e) => grid.onLayout(e.nativeEvent.layout.width)}
          data={list}
          numColumns={grid.cols}
          keyExtractor={cardKey}
          initialNumToRender={6}
          maxToRenderPerBatch={4}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: insets.bottom + 40 + miniSpace }}
          columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
          ListHeaderComponent={
            <View className="flex-row items-center gap-3 pb-5" style={{ paddingTop: insets.top + 16 }}>
              <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="more-back" />
              <View className="min-w-0 flex-1">
                <Text variant="title" testID="page-title">
                  {title}
                </Text>
                <Text variant="muted">{line}</Text>
              </View>
            </View>
          }
          ListEmptyComponent={<Empty title={t('Nothing here yet')} text={t('Come back when your server has downloaded more.')} />}
          renderItem={renderItem}
        />
      </PullToRefresh>
      <ClockStrip />
      {dialog}
      {toast ? (
        <View className="absolute left-4 right-4 items-start" style={{ bottom: insets.bottom + 16 }} pointerEvents="none">
          <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="more-toast">
            {toast}
          </Balloon>
        </View>
      ) : null}
    </View>
  );
}
