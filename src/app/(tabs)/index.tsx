/**
 * Home (1.8.0): the greeting, then one row to go on with: the Bookmark for what was open last and the other
 * series and books in progress two to a column beside it. Below, Just released (series, ebooks and audiobooks
 * mixed, by the day they came out), New on the server (the same mix, by when it arrived), Discover for manhua,
 * books and audiobooks, then Short reads and Read again. Each row has "See more", which opens the row in full
 * on a page of its own (1.17.0; some opened the Library before). Three moods: reading, all read, and the
 * first day with nothing on the shelf yet.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookTile } from '@/domains/books/components/BookTile';
import { ContinueRow, CoverRow, type Tile } from '@/domains/home/components/HomeRows';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { host, useTabBarSpace } from '@/domains/shell/components/AppNav';
import { SectionTitle } from '@/shared/ui/organisms/PageHeader';
import { Bookmark, SeriesTile } from '@/domains/series/components/SeriesCard';
import { ErrorView, SymbolPanel } from '@/shared/ui/organisms/states';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Loader } from '@/shared/ui/atoms/loader';
import { Skeleton } from '@/shared/ui/atoms/misc';
import { Text } from '@/shared/ui/atoms/text';
import type { BookCard } from '@/domains/books/model/types';
import type { DiscoverEvent } from '@/domains/home/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import { useWarmNext } from '@/domains/reader/hooks/useWarmChapter';
import { useDownloadsIndex } from '@/domains/reader/hooks/downloads';
import {
  arrivedLine,
  continueItems,
  discover,
  discoverBooks,
  forYouNote,
  fromPicks,
  greeting,
  homeLine,
  justReleased,
  newOnServer,
  readAgain,
  releasedLine,
  shortReads,
} from '@/domains/home/model/home';
import { WIDE_SCREEN } from '@/shared/lib/screen';
import { cardKey, mixCards, type LibraryCard } from '@/domains/library/model/library';
import { libraryHref, moreHref } from '@/domains/library/model/links';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { homeKey, loadHome } from '@/domains/home/services/loadHome';
import { libraryKey, loadLibrary } from '@/domains/library/services/loadLibrary';
import { useShown } from '@/shared/lib/useShown';
import { useApi } from '@/shared/api/useApi';
import { cached, isFresh, load as loadOnce, restore } from '@/shared/api/cache';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

const DAY_MS = 86_400_000;
/** The Library's list is asked for this long after Home shows (ms), and not when it is this fresh. */
const AFTER_HOME_MS = 1_500;
const LIBRARY_AHEAD_MS = 60_000;

function HomeSkeleton({ wide }: { wide: boolean }) {
  const insets = useSafeAreaInsets();
  const heroW = wide ? 440 : 280;
  return (
    <View className={cn('flex-1 gap-5 overflow-hidden bg-background', wide ? 'px-8' : 'px-4')} style={{ paddingTop: insets.top + 24 }}>
      <View>
        <Text variant="title">{greeting()}</Text>
        <View className="flex-row items-center gap-2">
          <Loader />
          <Text variant="muted">{t('Opening your library')}</Text>
        </View>
      </View>
      <Skeleton className="h-5 w-40" />
      <View className="flex-row gap-3">
        <Skeleton className="aspect-video rounded-lg border-hairline border-tone-strong" style={{ width: heroW }} />
        <View className="gap-2.5" style={{ width: wide ? 300 : 240 }}>
          <Skeleton className="flex-1 rounded-lg border-hairline border-tone-strong" />
          <Skeleton className="flex-1 rounded-lg border-hairline border-tone-strong" />
        </View>
      </View>
      <Skeleton className="h-5 w-36" />
      <View className="flex-row gap-3">
        {[0, 1, 2, 3].map((i) => (
          <View key={i} className="gap-2" style={{ width: 112 }}>
            <Skeleton className="aspect-[2/3] w-full rounded-md border-hairline border-tone-strong" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-2.5 w-1/2" />
          </View>
        ))}
      </View>
    </View>
  );
}

export default function Home() {
  const language = useLanguageStamp(); // texts made in a useMemo follow it
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const { account, client } = useSession();
  const downloads = useDownloadsIndex();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ series: number; path: string | null } | null>(null);
  const [mainW, setMainW] = useState(0);
  const { me, adultKey } = useMe();
  const hasBooks = !!(me?.books && me.books.ebooks + me.books.audiobooks > 0);
  // one small answer with what the rows can show (1.46.0); an older server's lists are put together there
  const home = useApi(homeKey(adultKey), (api) => loadHome(api, adultKey));
  const { data, error, refreshing, reload } = home;
  const loading = home.loading && !data;
  const picks = data?.picks ?? null;

  // The whole list is for the Library: fetched behind Home, so that opens at once too
  const shown = !!data;
  useEffect(() => {
    if (!client || !shown) return;
    const timer = setTimeout(() => {
      const key = libraryKey(adultKey);
      void (async () => {
        await restore(client, key);
        if (!isFresh(client, key, LIBRARY_AHEAD_MS)) await loadOnce(client, key, () => loadLibrary(client, key));
      })().catch(() => {});
    }, AFTER_HOME_MS);
    return () => clearTimeout(timer);
  }, [client, shown, adultKey]);

  const derived = useMemo(() => {
    void language; // its texts follow it
    if (!data) return null;
    const shelf = data.series.filter((s) => s.in_library);
    const open = continueItems(data.cont, data.book_cont);
    const cards = mixCards(data.series, data.books);
    return {
      shelf,
      open,
      released: justReleased(cards),
      arrived: newOnServer(cards),
      discover: (picks ? fromPicks(picks.series, data.series) : discover(data.series, shelf).map((item) => ({ item, reason: '' }))),
      ebooks: (picks ? fromPicks(picks.ebooks, data.books) : discoverBooks(data.books, 'ebook').map((item) => ({ item, reason: '' }))),
      audiobooks: (picks ? fromPicks(picks.audiobooks, data.books) : discoverBooks(data.books, 'audiobook').map((item) => ({ item, reason: '' }))),
      short: shortReads(data.series.filter((s) => !s.in_library)),
      again: readAgain(shelf),
    };
  }, [data, picks, language]);

  useShown('home', !!derived);

  // What was on screen, for the picks to learn from without asking anything: the first covers of each
  // Discover row (what a phone shows without scrolling, and a little more), once for each answer
  useEffect(() => {
    if (!client || !picks || !derived) return;
    const events: DiscoverEvent[] = [
      ...derived.discover.slice(0, 6).map((x) => ({ type: 'shown' as const, item: 'series' as const, id: x.item.id })),
      ...derived.ebooks.slice(0, 6).map((x) => ({ type: 'shown' as const, item: 'book' as const, id: x.item.id })),
      ...derived.audiobooks.slice(0, 6).map((x) => ({ type: 'shown' as const, item: 'book' as const, id: x.item.id })),
    ];
    if (events.length) client.discoverEvents(events).catch(() => {});
  }, [client, picks, derived]);

  // The Bookmark shows the series' artwork: its banner when it has one.
  const first = derived?.open[0];
  useWarmNext(first?.kind === 'series' ? first.s.next?.id : null);
  const heroSeries = first?.kind === 'series' ? first.s.id : null;
  const sentBanner = heroSeries !== null && data?.banner?.series_id === heroSeries ? data.banner.path : undefined;
  const knownBanner = sentBanner !== undefined ? sentBanner : heroSeries !== null ? cached<string | null>(client, `banner-${heroSeries}`)?.data : undefined;
  const bannerPath = sentBanner === undefined && heroSeries !== null && banner?.series === heroSeries ? banner.path : (knownBanner ?? null);
  useEffect(() => {
    if (!client || heroSeries === null || sentBanner !== undefined) return;
    // asked once a day for a series: Home runs this again each time it comes back into view
    const key = `banner-${heroSeries}`;
    let live = true;
    const show = (path: string | null) => live && setBanner({ series: heroSeries, path });
    void (async () => {
      await restore(client, key);
      const known = cached<string | null>(client, key);
      if (known) show(known.data);
      if (known && Date.now() - known.at < DAY_MS) return;
      show(await loadOnce(client, key, async () => (await client.series(heroSeries)).banner ?? null));
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [client, heroSeries, sentBanner]);

  if (loading) return <HomeSkeleton wide={wide} />;
  if (error && !data) {
    const saved = downloads.supported && Object.keys(downloads.index).length > 0;
    return (
      <View className="flex-1 bg-background">
        <View className={wide ? 'px-8' : 'px-4'} style={{ paddingTop: insets.top + 24 }}>
          <Text variant="title">{greeting()}</Text>
        </View>
        <ErrorView
          message={t('The server at {host} did not answer. Your library and your place in each series are saved.', { host: host(account?.server) })}
          onRetry={() => reload()}>
          {saved ? <Button variant="outline" title={t('Read what is on this device')} onPress={() => router.navigate(libraryHref({ scope: 'mine' }))} /> : null}
        </ErrorView>
      </View>
    );
  }
  if (!data || !derived) return null;

  const firstDay = data.on_shelf === 0 && derived.open.length === 0 && !data.books_kept;
  const allRead = !firstDay && derived.open.length === 0;
  const pad = wide ? 32 : 16;
  const tileW = wide ? 120 : 112;
  // Search looks through everything on the server, not only the shelf.
  const searchAll = (q?: string) => router.navigate(libraryHref({ scope: 'server', q: q ?? '', focus: !q }));

  const header = (
    <View className="flex-row items-center gap-3" style={{ paddingTop: insets.top + 24 }}>
      <View className="min-w-0 flex-1">
        <Text variant="title" testID="page-title">
          {firstDay ? t('Welcome') : greeting()}
        </Text>
        <Text variant="muted" testID="home-line">
          {firstDay
            ? tn('{n} series on {server}', data.total, { server: host(account?.server) || t('your server') })
            : homeLine(data.new_today, data.waiting)}
        </Text>
      </View>
      {wide ? (
        <View style={{ width: 300 }}>
          <Input
            testID="home-search"
            icon="search"
            placeholder={t('Search everything')}
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={(e) => searchAll(e.nativeEvent.text ?? search)}
            returnKeyType="search"
          />
        </View>
      ) : (
        <IconButton variant="outline" icon="search" label={t('Search everything')} testID="home-search" onPress={() => searchAll()} />
      )}
    </View>
  );

  // Tiles: a manhua cover, or a book at the same height (a square audiobook is wider)
  const chaptersLine = (s: SeriesCard) => tn('{n} chapters', s.chapters);
  const seriesTile = (s: SeriesCard, subtitle: string, key = `s${s.id}`): Tile => ({
    key,
    width: tileW,
    // the unread Stamp only for series on the shelf
    node: <SeriesTile s={s} width={tileW} subtitle={subtitle} stamp={!!s.in_library} />,
  });
  const bookTile = (b: BookCard, subtitle?: string): Tile => {
    // a square audiobook cover is a little wider than a 2:3 one, not as tall: rows stay light
    const w = b.kind === 'audiobook' ? Math.round(tileW * 1.25) : tileW;
    return { key: `b${b.id}`, width: w, node: <BookTile b={b} width={w} subtitle={subtitle} /> };
  };
  // (a series or a book, with what is new about it under the cover)
  const cardTile = (c: LibraryCard, line: string): Tile => (c.book ? bookTile(c.book, line) : seriesTile(c, line, cardKey(c)));
  const row = { wide, pad };

  // Reading: one row with the Bookmark and everything else open
  let top: ReactNode = null;
  if (firstDay) {
    // the series that arrived last
    const start = derived.arrived.find((c) => !c.book) ?? data.series[0];
    top = start ? (
      <View className="gap-2">
        <SectionTitle title={t('Start here')} />
        <View className="pt-2" style={wide ? { maxWidth: 520 } : undefined}>
          <Bookmark testID="bookmark" s={start} label={t('Start Chapter 1')} meta={chaptersLine(start)} href={`/series/${start.id}`} />
        </View>
      </View>
    ) : null;
  } else if (allRead) {
    top = (
      <View testID="all-read" className="flex-row items-center gap-4 rounded-lg border-rule border-keyline bg-card p-2.5">
        <SymbolPanel symbol="glint" stock="wakaba" className="h-24 w-24" />
        <View className="min-w-0 flex-1 gap-1">
          <Text variant="heading">{t('All read')}</Text>
          <Text variant="muted">{t('New chapters show up here as your server downloads them.')}</Text>
        </View>
      </View>
    );
  } else {
    top = (
      <ContinueRow
        items={derived.open}
        art={bannerPath && client ? client.imageUrl(bannerPath) : null}
        wide={wide}
        pad={pad}
        width={mainW || width}
      />
    );
  }

  const releasedRow = (
    <CoverRow
      {...row}
      title={t('Just released')}
      note={hasBooks ? t('Chapters, books and audiobooks that came out last') : t('The chapters that came out last')}
      tiles={derived.released.map((c) => cardTile(c, releasedLine(c)))}
      onMore={() => router.navigate(moreHref('just-released'))}
      testID="just-released"
    />
  );
  const arrivedRow = (
    <CoverRow
      {...row}
      title={t('New on the server')}
      note={t('What arrived on your server last')}
      tiles={derived.arrived.map((c) => cardTile(c, arrivedLine(c)))}
      onMore={() => router.navigate(moreHref('new-on-server'))}
      testID="new-on-server"
    />
  );
  const discoverManhua = (
    <CoverRow
      {...row}
      title={allRead ? t('Start something new') : t('Discover manhua')}
      note={forYouNote(picks, t('On your server, close to what you read'))}
      tiles={derived.discover.map(({ item: s, reason }) => seriesTile(s, reason || chaptersLine(s)))}
      onMore={() => router.navigate(moreHref('discover'))}
      testID="discover"
    />
  );
  const discoverEbooks = (
    <CoverRow
      {...row}
      title={t('Discover books')}
      note={picks ? t('Picked for you from what you read') : t('Close to what you read')}
      tiles={derived.ebooks.map(({ item: b, reason }) => bookTile(b, reason || undefined))}
      onMore={() => router.navigate(moreHref('discover-books'))}
      testID="discover-books"
    />
  );
  const discoverAudio = (
    <CoverRow
      {...row}
      title={t('Discover audiobooks')}
      note={picks ? t('Picked for you from what you read and hear') : t('Close to what you read and hear')}
      tiles={derived.audiobooks.map(({ item: b, reason }) => bookTile(b, reason || undefined))}
      onMore={() => router.navigate(moreHref('discover-audiobooks'))}
      testID="discover-audiobooks"
    />
  );
  const short = (
    <CoverRow
      {...row}
      title={t('Short reads')}
      note={t('Under 10 chapters')}
      tiles={derived.short.map((s) => seriesTile(s, chaptersLine(s)))}
      onMore={() => router.navigate(moreHref('short-reads'))}
      testID="short-reads"
    />
  );
  const again = (
    <CoverRow
      {...row}
      title={t('Read again')}
      note={t('Finished on your shelf')}
      tiles={derived.again.map((s) => seriesTile(s, chaptersLine(s)))}
      onMore={() => router.navigate(moreHref('read-again'))}
      testID="read-again"
    />
  );
  return (
    <PullToRefresh
      peek
      refreshing={refreshing}
      onRefresh={() => reload(true)}>
      <ScrollView
        testID="home"
        className="flex-1 bg-background"
        contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: barSpace + 40, gap: 28 }}
        onLayout={(e) => setMainW(Math.round(e.nativeEvent.layout.width))}>
        {header}
        {top}
        {releasedRow}
        {arrivedRow}
        {discoverManhua}
        {discoverEbooks}
        {discoverAudio}
        {allRead ? null : short}
        {again}
      </ScrollView>
    </PullToRefresh>
  );
}
