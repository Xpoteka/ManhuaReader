/**
 * A series: the SeriesHeader (banner, cover, facts) crossed by the Obi that opens the next page, the
 * library Seal, "Keep on this device", what it is about, and the chapters by volume.
 */
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Refresh } from '@/components/Refresh';
import { Cover, useCoverUri } from '@/components/Cover';
import { SavingBand } from '@/components/DeviceSheet';
import { placeIn } from '@/components/SeriesCard';
import { Links, People, Related, Tags } from '@/components/SeriesExtras';
import { MatchSheet, ScraperLine } from '@/components/SeriesAdmin';
import { SeriesLists } from '@/components/SeriesLists';
import { Sheet, SheetAction, useConfirm } from '@/components/Sheet';
import { ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button, IconButton } from '@/components/ui/button';
import { CaptionBox } from '@/components/ui/caption-box';
import { Icon } from '@/components/ui/icon';
import { Loader } from '@/components/ui/loader';
import { Obi } from '@/components/ui/obi';
import { Balloon, useToast } from '@/components/ui/balloon';
import { SealMark } from '@/components/ui/seal';
import { UnreadDot } from '@/components/ui/stamp';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { DotRow, ToneFade } from '@/components/ui/tone';
import type { ChapterItem, SeriesDetail } from '@/lib/api';
import { useDownloads } from '@/lib/downloads';
import { mainCastFirst, publishedRange, scoreLabel, staffByName, volumeLabel } from '@/lib/metadata';
import { formatBytes } from '@/lib/offline-types';
import { usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

/** "page 9 of 24" for a chapter being read, or null. */
function placeText(ch: ChapterItem): string | null {
  const p = ch.progress;
  if (!p || p.completed || (p.page === 0 && !p.pages)) return null;
  const pages = p.pages ?? ch.pages;
  return pages ? `page ${p.page + 1} of ${pages}` : `page ${p.page + 1}`;
}

/** "2 Dec", or "2 Dec 2024" in another year. */
function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year,
  });
}

type Row = { kind: 'volume'; key: string; label: string } | { kind: 'chapter'; key: string; ch: ChapterItem };

export default function SeriesScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, handleError, account } = useSession();
  const downloads = useDownloads();
  const { prefs, update } = usePrefs();
  const shelf = useShelf();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const { data, error, loading, refreshing, reload, setData } = useApi(`series-${seriesId}`, (cl) => cl.series(seriesId));
  const art = useCoverUri(seriesId, data?.poster);
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<{
    title: string;
    actions: SheetAction[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [matching, setMatching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const kept = !!prefs.keep[String(seriesId)];

  const rows = useMemo(() => {
    const list = data?.chapter_list ?? [];
    const out: Row[] = [];
    let last: string | null | undefined;
    for (const ch of newestFirst ? [...list].reverse() : list) {
      const v = volumeLabel(ch);
      if (v && v !== last) out.push({ kind: 'volume', key: `v-${ch.id}`, label: v });
      last = v;
      out.push({ kind: 'chapter', key: String(ch.id), ch });
    }
    return out;
  }, [data, newestFirst]);

  // the first look-up of artwork and details runs in the background on the server: ask again
  const pending = data?.metadata === 'pending';
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => void reload(), 30_000);
    return () => clearTimeout(t);
  }, [pending, reload]);

  // Keep on this device: unread chapters not on the device yet are saved when the series opens.
  useEffect(() => {
    if (!kept || !data || !client || !downloads.supported) return;
    const missing = data.chapter_list.filter((ch) => !ch.progress?.completed && downloads.stateOf(ch.id) === 'none');
    if (missing.length)
      downloads.enqueue(
        client,
        missing.map((ch) => ({
          chapterId: ch.id,
          label: ch.label,
          seriesTitle: data.title,
        })),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kept, data, client]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (loading) return <Loading label="Opening the series" />;
  if (error && !data) return <ErrorView title="The series did not load" message={error} onRetry={() => reload()} />;
  if (!data || !client) return null;
  const s: SeriesDetail = data;

  async function mark(body: Parameters<NonNullable<typeof client>['mark']>[0]) {
    setBusy(true);
    try {
      await client!.mark(body);
      await reload();
    } catch (e) {
      setNotice(handleError(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleLibrary() {
    const want = !s.in_library;
    setData((cur) => (cur ? { ...cur, in_library: want } : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? { ...cur, in_library: !want } : cur));
    else say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
  }

  function save(list: ChapterItem[]) {
    downloads.enqueue(
      client!,
      list
        .filter((ch) => downloads.stateOf(ch.id) === 'none')
        .map((ch) => ({
          chapterId: ch.id,
          label: ch.label,
          seriesTitle: s.title,
        })),
    );
  }

  function chapterMenu(ch: ChapterItem) {
    const read = ch.progress?.completed;
    const actions: SheetAction[] = [
      read
        ? {
            label: 'Mark as unread',
            icon: 'eye-off',
            onPress: () => void mark({ chapter_ids: [ch.id], read: false }),
            testID: 'mark-unread',
          }
        : {
            label: 'Mark as read',
            icon: 'check',
            onPress: () => void mark({ chapter_ids: [ch.id], read: true }),
            testID: 'mark-read',
          },
      {
        label: 'Mark this and earlier as read',
        icon: 'check-all',
        onPress: () => void mark({ series_id: s.id, up_to: ch.number, read: true }),
        testID: 'mark-earlier',
      },
    ];
    if (downloads.supported) {
      const st = downloads.stateOf(ch.id);
      if (st === 'done')
        actions.push({
          label: 'Remove from this device',
          icon: 'trash',
          destructive: true,
          onPress: () => void downloads.remove([ch.id]),
        });
      else if (st === 'none')
        actions.push({
          label: 'Save to this device',
          icon: 'download',
          onPress: () => save([ch]),
        });
    }
    setMenu({ title: `${s.title}, ${ch.label}`, actions });
  }

  const current = s.next && s.next.progress && !s.next.progress.completed ? s.next : null;

  function seriesMenu() {
    const actions: SheetAction[] = [
      {
        label: 'Mark all as read',
        icon: 'check-all',
        testID: 'mark-all-read',
        onPress: async () => {
          const place = current ? ` Your place in ${current.label} is cleared.` : '';
          if (
            await ask({
              title: 'Mark all as read?',
              text: `Every chapter of ${s.title} on the server.${place}`,
              ok: 'Mark read',
            })
          )
            void mark({ series_id: s.id, read: true });
        },
      },
      {
        label: 'Mark all as unread',
        icon: 'eye-off',
        testID: 'mark-all-unread',
        onPress: async () => {
          if (
            await ask({
              title: 'Mark all as unread?',
              text: `Your progress in ${s.title} is cleared.`,
              ok: 'Mark unread',
            })
          )
            void mark({ series_id: s.id, read: false });
        },
      },
    ];
    if (downloads.supported) {
      actions.push({
        label: 'Save unread chapters to this device',
        icon: 'download',
        onPress: () => save(s.chapter_list.filter((ch) => !ch.progress?.completed)),
      });
      actions.push({
        label: 'Save all chapters to this device',
        icon: 'download',
        onPress: () => save(s.chapter_list),
      });
    }
    actions.push(
      s.in_library
        ? {
            label: 'Remove from my library',
            icon: 'close',
            destructive: true,
            testID: 'remove-from-library',
            onPress: () => void toggleLibrary(),
          }
        : {
            label: 'Add to my library',
            icon: 'plus',
            testID: 'add-to-library',
            onPress: () => void toggleLibrary(),
          },
    );
    if (account?.role === 'admin') {
      actions.push({ label: 'Fix match and 18+', icon: 'search', testID: 'fix-match', onPress: () => setMatching(true) });
    }
    setMenu({ title: s.title, actions });
  }

  const next = s.next;
  const obi = next
    ? {
        label: placeIn(current) ? `Continue ${next.label}` : s.read === 0 ? `Start reading ${next.label}` : `Read ${next.label}`,
        meta: placeIn(current) ?? (s.read === 0 ? `${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'}` : undefined),
      }
    : null;
  const wide = width >= 760;
  const status = s.status && s.status !== 'unknown' ? s.status[0].toUpperCase() + s.status.slice(1) : null;
  const people = [...new Set([...s.authors, ...s.artists])];
  const score = scoreLabel({
    score: s.score ?? null,
    rating: s.rating ?? null,
  });
  const published = publishedRange({
    start_date: s.start_date ?? null,
    end_date: s.end_date ?? null,
    status: s.status,
  });
  const cast = mainCastFirst(s.characters).map((p) => ({
    name: p.name,
    sub: p.role,
    person: p,
  }));
  const staffList = staffByName(s.staff);
  const staff = staffList.some((x) => x.person.image)
    ? staffList.map((x) => ({
        name: x.name,
        sub: x.roles.join(', ') || null,
        person: x.person,
      }))
    : [];
  const altTitle = s.alt_titles.find((t) => t && t !== s.title);
  const savedHere = Object.values(downloads.index).filter((e) => e.seriesId === s.id);
  const savedBytes = savedHere.reduce((n, e) => n + e.bytes, 0);
  // Wide: one centred column, as wide as the chapter list (936 at most), with 32 at the least on each side.
  const pad = wide ? Math.max(32, (width - 936) / 2) : 16;
  const bannerH = wide ? 220 : 132;
  const coverW = wide ? 176 : 112;
  const bannerUri = s.banner ? client.imageUrl(s.banner) : art.uri;

  const header = (
    <View className="gap-5 pb-2">
      {/* SeriesHeader */}
      <View>
        <View style={{ height: bannerH }} className="overflow-hidden bg-muted" testID={s.banner ? 'banner' : undefined}>
          {bannerUri ? (
            <Image
              source={{
                uri: bannerUri,
                cacheKey: s.banner ? client.url(s.banner) : art.cacheKey,
              }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
            />
          ) : null}
          <ToneFade color={c.bg} />
        </View>
        <View
          className="flex-row items-end"
          style={{
            marginTop: wide ? -120 : -72,
            paddingHorizontal: pad,
            gap: wide ? 20 : 12,
          }}>
          <Cover seriesId={s.id} poster={s.poster} title={s.title} style={{ width: coverW }} />
          <View className="min-w-0 flex-1 flex-row flex-wrap gap-1.5" style={{ paddingBottom: obi ? 44 + 12 : 4 }}>
            {s.type ? <Badge label={s.type} /> : null}
            {status ? <Badge label={status} /> : null}
            {published ? <Badge label={published} /> : s.year ? <Badge label={s.year} /> : null}
            {score ? (
              <Badge testID="score">
                <Icon name="star" size={12} />
                <Text>{score}</Text>
              </Badge>
            ) : null}
            {s.adult ? <Badge variant="adult" label="18+" /> : null}
          </View>
        </View>
        {obi ? (
          <View style={{ marginTop: -44 }}>
            <Obi
              testID="read-next"
              label={obi.label}
              meta={obi.meta}
              flush
              style={{ paddingHorizontal: pad }}
              onPress={() => router.push(`/read/${next!.id}`)}
            />
          </View>
        ) : s.chapters ? (
          <View style={{ marginTop: 12, paddingHorizontal: pad }}>
            <Obi testID="read-again" quiet label="All read. Read again" onPress={() => router.push(`/read/${s.chapter_list[0].id}`)} />
          </View>
        ) : null}
      </View>

      <View className="gap-4" style={{ paddingHorizontal: pad }}>
        <View className="gap-1">
          <Text variant={wide ? 'title-xl' : 'title'} testID="series-title">
            {s.title}
          </Text>
          {altTitle ? (
            <Text numberOfLines={1} variant="muted">
              {altTitle}
            </Text>
          ) : null}
          {people.length ? <Text variant="muted">{people.join(', ')}</Text> : null}
        </View>

        <View className="flex-row flex-wrap items-center gap-3">
          {typeof s.in_library === 'boolean' ? (
            <Button
              testID="toggle-library"
              variant="outline"
              size="sm"
              busy={shelf.pending === s.id}
              onPress={() => void toggleLibrary()}
              accessibilityLabel={s.in_library ? `${s.title} is in my library. Remove it` : `Add ${s.title} to my library`}>
              {s.in_library ? <SealMark size={18} flat className="border-0" /> : <Icon name="plus" size={16} />}
              <Text>{s.in_library ? 'In my library' : 'Add to library'}</Text>
            </Button>
          ) : null}
          <Text variant="caption" className="text-muted-foreground" testID="series-facts">
            {s.chapters} {s.chapters === 1 ? 'chapter' : 'chapters'}
            {s.total_chapters > s.chapters ? ` of ${s.total_chapters}` : ''}, {s.unread} unread
          </Text>
        </View>
        {shelf.error ? (
          <Text variant="ui" className="text-destructive">
            {shelf.error}
          </Text>
        ) : null}
        <ScraperLine seriesId={s.id} />
        <SeriesLists key={s.id} seriesId={s.id} title={s.title} rating={s.my_rating} />

        {downloads.supported ? (
          <View className="flex-row items-center gap-4 rounded-lg border border-border bg-card px-4 py-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text variant="ui-strong">Keep on this device</Text>
              <Text variant="caption" className="text-muted-foreground">
                {kept ? 'New chapters are saved as they arrive.' : 'Save new chapters as they arrive.'}
                {savedHere.length ? ` ${savedHere.length} saved, ${formatBytes(savedBytes)}.` : ''}
              </Text>
            </View>
            <Switch
              testID="keep-on-device"
              label="Keep on this device"
              value={kept}
              onValueChange={(v) => update({ keep: { ...prefs.keep, [String(s.id)]: v } })}
            />
          </View>
        ) : null}

        {s.description ? (
          <View className="items-start gap-1">
            <Text numberOfLines={expanded ? undefined : 4}>{s.description}</Text>
            {s.description.length > 180 ? (
              <Button variant="link" size="sm" title={expanded ? 'Show less' : 'Show more'} onPress={() => setExpanded(!expanded)} />
            ) : null}
          </View>
        ) : null}

        <Tags tags={s.tags} genres={s.genres} />
        {pending ? (
          <View className="flex-row items-center gap-2">
            <Loader />
            <Text variant="caption" className="text-muted-foreground">
              Looking up artwork, cast and tags
            </Text>
          </View>
        ) : null}
        <People title="Cast" people={cast} testID="characters" />
        <People title="Staff" people={staff} testID="staff" />
        <Related relations={s.relations} />
        <Links links={s.links} />
        {notice ? (
          <Text variant="ui" className="text-destructive">
            {notice}
          </Text>
        ) : null}

        <View className="mt-2 flex-row items-center gap-3">
          <Text variant="heading">Chapters</Text>
          {busy ? <Loader /> : null}
          <View className="flex-1" />
          <Button
            testID="sort-chapters"
            variant="ghost"
            size="sm"
            title={newestFirst ? 'Newest first' : 'Oldest first'}
            icon={newestFirst ? 'sort-down' : 'sort-up'}
            onPress={() => setNewestFirst(!newestFirst)}
          />
        </View>
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList
        testID="chapters"
        data={rows}
        keyExtractor={(r) => r.key}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: insets.bottom + 72 }}
        refreshControl={<Refresh refreshing={refreshing} onRefresh={() => reload(true)} />}
        renderItem={({ item }) => {
          const inner = { paddingHorizontal: pad } as const;
          if (item.kind === 'volume') {
            return (
              <View style={inner} className="mb-1 mt-4">
                <CaptionBox>{item.label}</CaptionBox>
              </View>
            );
          }
          const { ch } = item;
          const read = !!ch.progress?.completed;
          const place = placeText(ch);
          const isCurrent = !!place;
          const dl = downloads.supported ? downloads.stateOf(ch.id) : 'none';
          const date = shortDate(ch.published_at);
          return (
            <View style={inner}>
              <View
                className={cn(
                  'min-h-[52px] flex-row items-center gap-3 py-2 pl-2 pr-1',
                  isCurrent ? 'rounded-md bg-seal-wash' : 'border-b-hairline border-border',
                )}>
                <Pressable
                  testID={`chapter-${ch.id}`}
                  role="link"
                  accessibilityLabel={`${ch.label}${ch.title && ch.title !== ch.label ? `, ${ch.title}` : ''}${read ? ', read' : ''}`}
                  onPress={() => router.push(`/read/${ch.id}`)}
                  onLongPress={() => chapterMenu(ch)}
                  className={cn('min-w-0 flex-1 flex-row items-center gap-3', Platform.select({ web: 'cursor-pointer' }))}>
                  <View className="w-3.5 items-center">{read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}</View>
                  <View className="min-w-0 shrink gap-0.5">
                    <Text numberOfLines={1} variant={read ? 'ui' : 'ui-strong'} className={read ? 'text-muted-foreground' : ''}>
                      {ch.label}
                      {ch.title && ch.title !== ch.label ? (
                        <Text variant="ui" className="text-muted-foreground">
                          {' '}
                          {ch.title}
                        </Text>
                      ) : null}
                    </Text>
                    {place ? (
                      <Text variant="caption-strong" className="text-seal-ink">
                        {place}
                      </Text>
                    ) : null}
                  </View>
                  <View className="relative h-1.5 min-w-4 flex-1">
                    <DotRow color={c.tone} />
                  </View>
                  {date ? (
                    <Text variant="caption" className="text-muted-foreground">
                      {date}
                    </Text>
                  ) : null}
                </Pressable>
                {dl === 'done' ? <Icon name="downloaded" size={16} className="text-success" /> : null}
                {dl === 'downloading' ? <Loader className="bg-muted-foreground" label="Saving" /> : null}
                {dl === 'queued' ? <View className="h-1.5 w-1.5 rounded-full bg-muted-foreground" accessibilityLabel="Waiting to save" /> : null}
                <IconButton
                  icon="more"
                  size="sm"
                  className="h-8 w-8 px-0"
                  label={`Actions for ${ch.label}`}
                  onPress={() => chapterMenu(ch)}
                  testID={`chapter-menu-${ch.id}`}
                />
              </View>
            </View>
          );
        }}
      />
      <View className="absolute left-0 right-0 flex-row items-center justify-between px-3" style={{ top: insets.top + 12 }}>
        <IconButton icon="back" label="Back" onPress={back} variant="outline" testID="series-back" />
        <IconButton icon="more-vertical" label="Series actions" onPress={seriesMenu} variant="outline" testID="series-menu" />
      </View>
      <View className="absolute bottom-0 left-0 right-0">
        {toast ? (
          <View className="items-start px-4 pb-4" pointerEvents="none">
            <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="series-toast">
              {toast}
            </Balloon>
          </View>
        ) : null}
        <SavingBand />
      </View>
      <Sheet title={menu?.title} actions={menu?.actions ?? null} onClose={() => setMenu(null)} />
      {matching ? <MatchSheet seriesId={s.id} title={s.title} onClose={() => setMatching(false)} onChanged={() => void reload()} /> : null}
      {dialog}
    </View>
  );
}
