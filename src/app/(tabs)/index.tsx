/**
 * Home: where the reader left off (the Bookmark), then rows of what to read next: new chapters on the shelf,
 * what was just released, Discover and other picks from the server. Each row has "See more", which opens the
 * whole list. Three moods: reading, all read, and the first day with nothing on the shelf yet.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookTile } from '@/components/books/BookTile';
import { Refresh } from '@/components/Refresh';
import { host, useTabBarSpace } from '@/components/AppNav';
import { SectionTitle } from '@/components/PageHeader';
import { Bookmark, ContinueCard, placeIn, SeriesTile, Strip } from '@/components/SeriesCard';
import { ErrorView, SymbolPanel } from '@/components/states';
import { Button, IconButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader } from '@/components/ui/loader';
import { Skeleton } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import type { BookCard, SeriesCard, Update } from '@/lib/api';
import { dayLabel } from '@/lib/dates';
import { useDownloads } from '@/lib/downloads';
import { discover, greeting, homeLine, newSeriesOf, readAgain, seriesOf, shortReads } from '@/lib/home';
import { WIDE_SCREEN } from '@/lib/layout';
import { libraryHref, moreHref } from '@/lib/links';
import { useMe } from '@/lib/me';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

const isToday = (iso: string | null) => !!iso && dayLabel(iso) === 'Today';

function Section({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <View className={cn('gap-2', className)}>
      <SectionTitle title={title} right={right} />
      {children}
    </View>
  );
}

function LinkButton({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) {
  return <Button variant="link" size="sm" title={title} onPress={onPress} testID={testID} />;
}

const TILE_GAP = 12;

/**
 * A row of covers with "See more" at the right. Phones scroll it sideways; wide screens show as many covers
 * as fit on one line, and "See more" opens the whole list.
 */
function Row({
  title,
  note,
  items,
  tileW,
  wide,
  onMore,
  testID,
}: {
  title: string;
  note?: string;
  items: { s: SeriesCard; subtitle?: string; key: string }[];
  tileW: number;
  wide: boolean;
  onMore: () => void;
  testID: string;
}) {
  const [w, setW] = useState(0);
  if (!items.length) return null;
  const fit = Math.max(1, Math.floor((w + TILE_GAP) / (tileW + TILE_GAP)));
  const tiles = (list: typeof items) => list.map((x) => <SeriesTile key={x.key} s={x.s} width={tileW} subtitle={x.subtitle} stamp={false} />);
  return (
    <View className="gap-2" testID={testID}>
      <SectionTitle
        title={title}
        right={
          <View className="flex-row items-center gap-3">
            {note && wide ? (
              <Text variant="caption" className="text-muted-foreground">
                {note}
              </Text>
            ) : null}
            <LinkButton title="See more" onPress={onMore} testID={`${testID}-more`} />
          </View>
        }
      />
      {wide ? (
        <View className="flex-row pt-2" style={{ gap: TILE_GAP }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {w ? tiles(items.slice(0, fit)) : null}
        </View>
      ) : (
        <Strip gap={TILE_GAP}>{tiles(items)}</Strip>
      )}
    </View>
  );
}

/** A row of books (1.6.0): the same shape as Row, with book covers (square ones for audiobooks). */
function BookRow({
  title,
  note,
  items,
  tileW,
  wide,
  onMore,
  testID,
}: {
  title: string;
  note?: string;
  items: BookCard[];
  tileW: number;
  wide: boolean;
  onMore: () => void;
  testID: string;
}) {
  const [w, setW] = useState(0);
  if (!items.length) return null;
  const fit = Math.max(1, Math.floor((w + TILE_GAP) / (tileW + TILE_GAP)));
  const tiles = (list: BookCard[]) => list.map((b) => <BookTile key={b.id} b={b} width={tileW} />);
  return (
    <View className="gap-2" testID={testID}>
      <SectionTitle
        title={title}
        right={
          <View className="flex-row items-center gap-3">
            {note && wide ? (
              <Text variant="caption" className="text-muted-foreground">
                {note}
              </Text>
            ) : null}
            <LinkButton title="See more" onPress={onMore} testID={`${testID}-more`} />
          </View>
        }
      />
      {wide ? (
        <View className="flex-row items-start pt-2" style={{ gap: TILE_GAP }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {w ? tiles(items.slice(0, fit)) : null}
        </View>
      ) : (
        <Strip gap={TILE_GAP}>{tiles(items)}</Strip>
      )}
    </View>
  );
}

function HomeSkeleton({ wide }: { wide: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View className={cn('flex-1 gap-5 bg-background', wide ? 'px-8' : 'px-4')} style={{ paddingTop: insets.top + 24 }}>
      <View>
        <Text variant="title">{greeting()}</Text>
        <View className="flex-row items-center gap-2">
          <Loader />
          <Text variant="muted">Opening your library</Text>
        </View>
      </View>
      <Skeleton className="aspect-video w-full max-w-[520px] rounded-lg border-hairline border-tone-strong" />
      <Skeleton className="h-5 w-36" />
      <Skeleton className="h-11 w-full rounded-md" />
      <View className="flex-row gap-3">
        {[0, 1, 2].map((i) => (
          <View key={i} className="flex-1 gap-2" style={{ maxWidth: 140 }}>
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
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const { account, client } = useSession();
  const downloads = useDownloads();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ series: number; url: string | null } | null>(null);
  const { me, adultKey } = useMe();
  const hasBooks = !!(me?.books && me.books.ebooks + me.books.audiobooks > 0);
  const { data, error, loading, refreshing, reload } = useApi(`home-${adultKey}-${hasBooks}`, async (api) => {
    // the rows take the newest chapter of each series, so one big download doesn't fill a row by itself
    const none: BookCard[] = [];
    const [all, cont, mine, mineRow, server, bookCont, bookNew] = await Promise.all([
      api.library('server'),
      api.continueReading(12),
      api.updates(40, 'mine'),
      api.updates(30, 'mine', true),
      api.updates(40, 'server', true),
      // books (1.6.0) never stop Home from opening
      hasBooks ? api.continueBooks(undefined, 20).catch(() => none) : none,
      hasBooks ? api.recentBooks(undefined, 20).catch(() => none) : none,
    ]);
    return { all, cont, mine, mineRow, server, bookCont, bookNew };
  });

  // The Bookmark shows the series' artwork: its banner when it has one.
  const hero = data?.cont[0];
  useEffect(() => {
    if (!client || !hero) return;
    let live = true;
    client
      .series(hero.id)
      .then((d) => live && setBanner({ series: hero.id, url: d.banner ? client.imageUrl(d.banner) : null }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, hero]);

  const derived = useMemo(() => {
    if (!data) return null;
    const shelf = data.all.filter((s) => s.in_library);
    const byId = new Map(data.all.map((s) => [s.id, s]));
    const card = (u: Update) => byId.get(u.series_id);
    const onShelf = seriesOf(data.mineRow).filter((u) => card(u));
    const shown = new Set(onShelf.map((u) => u.series_id));
    // Just released: everything new on the server, less what "New on your shelf" already shows.
    const released = seriesOf(data.server).filter((u) => card(u) && !shown.has(u.series_id));
    return {
      shelf,
      byId,
      onShelf,
      released,
      waiting: shelf.reduce((n, s) => n + s.unread, 0),
      newToday: data.mine.filter((u) => isToday(u.downloaded_at)).length,
      discover: discover(data.all, shelf),
      short: shortReads(data.all.filter((s) => !s.in_library)),
      again: readAgain(shelf),
      newSeries: newSeriesOf(data.all, data.server),
    };
  }, [data]);

  if (loading) return <HomeSkeleton wide={wide} />;
  if (error && !data) {
    const saved = downloads.supported && Object.keys(downloads.index).length > 0;
    return (
      <View className="flex-1 bg-background">
        <View className={wide ? 'px-8' : 'px-4'} style={{ paddingTop: insets.top + 24 }}>
          <Text variant="title">{greeting()}</Text>
        </View>
        <ErrorView
          message={`The server at ${host(account?.server)} did not answer. Your library and your place in each series are saved.`}
          onRetry={() => reload()}>
          {saved ? <Button variant="outline" title="Read what is on this device" onPress={() => router.navigate(libraryHref({ scope: 'mine' }))} /> : null}
        </ErrorView>
      </View>
    );
  }
  if (!data || !derived) return null;

  const firstDay = derived.shelf.length === 0 && data.cont.length === 0;
  const allRead = !firstDay && data.cont.length === 0;
  const pad = wide ? 32 : 16;
  const tileW = wide ? 120 : 112;
  // Search looks through everything on the server, not only the shelf.
  const searchAll = (q?: string) => router.navigate(libraryHref({ scope: 'server', q: q ?? '', focus: !q }));

  const header = (
    <View className="flex-row items-center gap-3" style={{ paddingTop: insets.top + 24 }}>
      <View className="min-w-0 flex-1">
        <Text variant="title" testID="page-title">
          {firstDay ? 'Welcome' : greeting()}
        </Text>
        <Text variant="muted" testID="home-line">
          {firstDay ? `${data.all.length} series on ${host(account?.server) || 'your server'}` : homeLine(derived.newToday, derived.waiting)}
        </Text>
      </View>
      {wide ? (
        <View style={{ width: 300 }}>
          <Input
            testID="home-search"
            icon="search"
            placeholder="Search everything"
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={(e) => searchAll(e.nativeEvent.text ?? search)}
            returnKeyType="search"
          />
        </View>
      ) : (
        <IconButton variant="outline" icon="search" label="Search everything" testID="home-search" onPress={() => searchAll()} />
      )}
    </View>
  );

  const chaptersLine = (s: SeriesCard) => `${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'}`;
  const fromUpdates = (list: Update[]) =>
    list.map((u) => ({ key: String(u.id), s: derived.byId.get(u.series_id)!, subtitle: `${u.label}, ${dayLabel(u.downloaded_at).toLowerCase()}` }));
  const fromSeries = (list: SeriesCard[], sub: (s: SeriesCard) => string = chaptersLine) => list.map((s) => ({ key: String(s.id), s, subtitle: sub(s) }));
  const row = { tileW, wide };

  // Reading: the Bookmark and the other open series
  let top: ReactNode = null;
  if (firstDay) {
    const start = derived.newSeries[0] ?? data.all[0];
    top = start ? (
      <Section title="Start here">
        <View style={wide ? { maxWidth: 520 } : undefined}>
          <Bookmark testID="bookmark" s={start} label="Start Chapter 1" meta={chaptersLine(start)} href={`/series/${start.id}`} />
        </View>
      </Section>
    ) : null;
  } else if (allRead) {
    top = (
      <View testID="all-read" className="flex-row items-center gap-4 rounded-lg border-rule border-keyline bg-card p-2.5">
        <SymbolPanel symbol="glint" stock="wakaba" className="h-24 w-24" />
        <View className="min-w-0 flex-1 gap-1">
          <Text variant="heading">All read</Text>
          <Text variant="muted">New chapters show up here as your server downloads them.</Text>
        </View>
      </View>
    );
  } else if (hero) {
    const next = hero.next!;
    const place = placeIn(next);
    const others = data.cont.slice(1);
    const bookmark = (
      <Bookmark
        testID="bookmark"
        s={hero}
        art={banner?.series === hero.id ? banner.url : null}
        label={place ? `Continue ${next.label}` : `Read ${next.label}`}
        meta={place ?? undefined}
        href={`/read/${next.id}`}
      />
    );
    top = wide ? (
      <View className="flex-row gap-4">
        <View style={{ width: 420 }}>{bookmark}</View>
        {others.length ? (
          <View className="flex-1 gap-2">
            <Text variant="subheading">Also open</Text>
            <View className="flex-row flex-wrap gap-2.5">
              {others.slice(0, 6).map((s) => (
                <View key={s.id} style={{ flexBasis: 230, flexGrow: 1, maxWidth: 360 }}>
                  <ContinueCard s={s} />
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    ) : (
      <View className="gap-6">
        {bookmark}
        {others.length ? (
          <Section title="Continue reading">
            <Strip>
              {others.map((s) => (
                <ContinueCard key={s.id} s={s} width={264} />
              ))}
            </Strip>
          </Section>
        ) : null}
      </View>
    );
  }

  const newOnShelf = (
    <Row
      {...row}
      title="New on your shelf"
      items={fromUpdates(derived.onShelf)}
      onMore={() => router.navigate(libraryHref({ scope: 'mine', sort: 'released' }))}
      testID="new-on-shelf"
    />
  );
  const justReleased = (
    <Row
      {...row}
      title="Just released"
      note="New chapters on your server"
      items={fromUpdates(derived.released)}
      onMore={() => router.navigate(libraryHref({ scope: 'server', sort: 'released' }))}
      testID="just-released"
    />
  );
  const disc = (title: string) => (
    <Row
      {...row}
      title={title}
      note="On your server, close to what you read"
      items={fromSeries(derived.discover)}
      onMore={() => router.navigate(moreHref('discover'))}
      testID="discover"
    />
  );
  const short = (
    <Row
      {...row}
      title="Short reads"
      note="Under 10 chapters"
      items={fromSeries(derived.short)}
      onMore={() => router.navigate(moreHref('short-reads'))}
      testID="short-reads"
    />
  );
  const again = (
    <Row
      {...row}
      title="Read again"
      note="Finished on your shelf"
      items={fromSeries(derived.again)}
      onMore={() => router.navigate(moreHref('read-again'))}
      testID="read-again"
    />
  );

  // Books and audiobooks (1.6.0): what is open, then what arrived
  const reading = data.bookCont.filter((b) => b.kind === 'ebook');
  const listening = data.bookCont.filter((b) => b.kind === 'audiobook');
  const openIds = new Set(data.bookCont.map((b) => b.id));
  const books = (
    <>
      <BookRow
        {...row}
        title={derived.shelf.length || data.cont.length ? 'Your books' : 'Continue reading'}
        note="Books you are reading"
        items={reading}
        onMore={() => router.navigate(libraryHref({ kind: 'ebook' }))}
        testID="continue-books"
      />
      <BookRow
        {...row}
        title="Continue listening"
        items={listening}
        onMore={() => router.navigate(libraryHref({ kind: 'audiobook' }))}
        testID="continue-listening"
      />
      <BookRow
        {...row}
        title="New books"
        note="Books and audiobooks that arrived lately"
        items={data.bookNew.filter((b) => !openIds.has(b.id))}
        onMore={() => router.navigate(libraryHref({ kind: me?.books?.ebooks ? 'ebook' : 'audiobook', scope: 'server' }))}
        testID="new-books"
      />
    </>
  );

  let bottom: ReactNode;
  if (firstDay) {
    bottom = (
      <>
        {justReleased}
        <Row
          {...row}
          title="New on your server"
          note="Series that arrived lately"
          items={fromSeries(derived.newSeries)}
          onMore={() => router.navigate(moreHref('new-series'))}
          testID="new-on-server"
        />
        {short}
      </>
    );
  } else if (allRead) {
    bottom = (
      <>
        {newOnShelf}
        {justReleased}
        {disc('Start something new')}
        {again}
      </>
    );
  } else {
    bottom = (
      <>
        {newOnShelf}
        {justReleased}
        {disc('Discover')}
        {short}
        {again}
      </>
    );
  }

  return (
    <ScrollView
      testID="home"
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: barSpace + 40, gap: 28 }}
      refreshControl={<Refresh refreshing={refreshing} onRefresh={() => reload(true)} />}>
      {header}
      {top}
      {reading.length || listening.length ? books : null}
      {bottom}
      {reading.length || listening.length ? null : books}
    </ScrollView>
  );
}
