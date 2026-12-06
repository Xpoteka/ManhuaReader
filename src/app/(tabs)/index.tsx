/**
 * Home: where the reader left off (the Bookmark), the reading week, what is new on the shelf and what to read
 * next from the server. Three moods: reading, all read, and the first day with nothing on the shelf yet.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { host } from '@/components/AppNav';
import { SectionTitle } from '@/components/PageHeader';
import { Bookmark, ContinueCard, placeIn, SeriesTile, Strip, UpdateRow } from '@/components/SeriesCard';
import { ErrorView, SymbolPanel } from '@/components/states';
import { Issue } from '@/components/WeekCard';
import { Button, IconButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader } from '@/components/ui/loader';
import { Skeleton } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import type { SeriesCard, Update } from '@/lib/api';
import { dayLabel } from '@/lib/dates';
import { useDownloads } from '@/lib/downloads';
import { chaptersPerDay, discover, greeting, homeLine, isoWeek, readAgain, shortReads, startOfWeek, weekLine } from '@/lib/home';
import { WIDE_SCREEN } from '@/lib/layout';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

const isToday = (iso: string | null) => !!iso && dayLabel(iso) === 'Today';

/** Distinct series of a list of updates, newest first. */
function seriesOf(ups: Update[]): Update[] {
  const seen = new Set<number>();
  return ups.filter((u) => (seen.has(u.series_id) ? false : (seen.add(u.series_id), true)));
}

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
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const { account, client } = useSession();
  const downloads = useDownloads();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState<{ chapter: number; url: string } | null>(null);
  const { data, error, loading, refreshing, reload } = useApi('home', async (api) => {
    const [all, cont, mine, server, week] = await Promise.all([
      api.library('server'),
      api.continueReading(12),
      api.updates(30, 'mine'),
      api.updates(40, 'server'),
      api.week(startOfWeek()).catch(() => ({ since: '', read: [] })),
    ]);
    return { all, cont, mine, server, week };
  });

  // The Bookmark shows the page where the reader stopped.
  const hero = data?.cont[0];
  useEffect(() => {
    const next = hero?.next;
    if (!client || !next) return;
    let live = true;
    client
      .chapter(next.id)
      .then((ch) => {
        const p = ch.pages[Math.min(next.progress?.completed ? 0 : (next.progress?.page ?? 0), ch.pages.length - 1)];
        if (live && p) setPage({ chapter: next.id, url: client.imageUrl(p.url) });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, hero?.next]);

  const derived = useMemo(() => {
    if (!data) return null;
    const shelf = data.all.filter((s) => s.in_library);
    const byId = new Map(data.all.map((s) => [s.id, s]));
    const perDay = chaptersPerDay(data.week.read);
    const newSeries = seriesOf(data.server.filter((u) => !byId.get(u.series_id)?.in_library))
      .map((u) => byId.get(u.series_id))
      .filter((s): s is SeriesCard => !!s);
    return {
      shelf,
      byId,
      perDay,
      waiting: shelf.reduce((n, s) => n + s.unread, 0),
      newToday: data.mine.filter((u) => isToday(u.downloaded_at)).length,
      discover: discover(data.all, shelf),
      short: shortReads(data.all.filter((s) => !s.in_library)),
      again: readAgain(shelf),
      newSeries: newSeries.length ? newSeries : data.all.filter((s) => !s.in_library && s.chapters > 0),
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
          {saved ? <Button variant="outline" title="Read what is on this device" onPress={() => router.navigate('/library')} /> : null}
        </ErrorView>
      </View>
    );
  }
  if (!data || !derived) return null;

  const firstDay = derived.shelf.length === 0 && data.cont.length === 0;
  const allRead = !firstDay && data.cont.length === 0;
  const pad = wide ? 32 : 16;
  const tileW = wide ? 120 : 112;
  const goLibrary = (q?: string) => router.navigate(q ? { pathname: '/library', params: { q } } : '/library');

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
            onSubmitEditing={() => goLibrary(search)}
            returnKeyType="search"
          />
        </View>
      ) : (
        <IconButton variant="outline" icon="search" label="Search everything" testID="home-search" onPress={() => goLibrary()} />
      )}
    </View>
  );

  const days = derived.perDay;
  const week = (
    <Issue
      testID="week"
      wide={wide}
      days={days}
      title={`Week ${isoWeek()}`}
      sub={weekLine(days) ?? (firstDay ? 'Your first stamp is one chapter away' : 'Nothing stamped yet this week')}
    />
  );

  const tiles = (list: SeriesCard[], subtitle?: (s: SeriesCard) => string) =>
    list.map((s) => <SeriesTile key={s.id} s={s} width={tileW} subtitle={subtitle?.(s)} stamp={false} />);
  const chaptersLine = (s: SeriesCard) => `${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'}`;

  // Reading: the Bookmark and the other open series
  let top: ReactNode = null;
  if (firstDay) {
    const start = derived.newSeries[0];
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
        page={page?.chapter === next.id ? page.url : null}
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

  const fresh = seriesOf(data.mine).slice(0, 8);
  const newInLibrary = fresh.length ? (
    <Section title="New in your library" right={<LinkButton title="All updates" onPress={() => router.navigate('/updates')} testID="all-updates" />}>
      {wide ? (
        <View>
          {fresh.slice(0, 5).map((u) => (
            <UpdateRow key={u.id} u={u} showDay />
          ))}
        </View>
      ) : (
        <Strip>
          {fresh.map((u) => {
            const s = derived.byId.get(u.series_id);
            if (!s) return null;
            return <SeriesTile key={u.id} s={s} width={tileW} subtitle={`${u.label}, ${dayLabel(u.downloaded_at).toLowerCase()}`} />;
          })}
        </Strip>
      )}
    </Section>
  ) : null;

  const picks = (title: string, note: string, list: SeriesCard[], testID: string, right?: ReactNode) =>
    list.length ? (
      <Section title={title} right={right ?? note}>
        <View testID={testID}>
          {wide ? <View className="flex-row flex-wrap gap-3">{tiles(list.slice(0, 5), chaptersLine)}</View> : <Strip>{tiles(list, chaptersLine)}</Strip>}
        </View>
      </Section>
    ) : null;

  let bottom: ReactNode;
  if (firstDay) {
    bottom = (
      <>
        {picks('New on your server', '', derived.newSeries.slice(0, 10), 'new-on-server', <LinkButton title="See everything" onPress={() => goLibrary()} />)}
        {picks('Short reads', 'Under 10 chapters', derived.short, 'short-reads')}
        {week}
      </>
    );
  } else if (allRead) {
    bottom = (
      <>
        {week}
        {picks('Start something new', 'On your server', derived.discover, 'discover')}
        {picks('Read again', 'Finished on your shelf', derived.again, 'read-again')}
      </>
    );
  } else {
    const disc = picks('Discover', wide ? 'On your server, close to what you read' : 'Close to what you read', derived.discover, 'discover');
    bottom = (
      <>
        {week}
        {wide ? (
          <View className="flex-row gap-8">
            <View className="flex-1" style={{ maxWidth: 480 }}>
              {newInLibrary}
            </View>
            <View className="flex-1">{disc}</View>
          </View>
        ) : (
          <>
            {newInLibrary}
            {disc}
          </>
        )}
      </>
    );
  }

  return (
    <ScrollView
      testID="home"
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 40, gap: 28 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.text} />}>
      {header}
      {top}
      {bottom}
    </ScrollView>
  );
}
