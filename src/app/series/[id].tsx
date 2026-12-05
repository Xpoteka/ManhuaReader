import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpNarrowWide,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCheck,
  CircleCheck,
  Download,
  Ellipsis,
  EllipsisVertical,
  EyeOff,
  Play,
  Star,
  Trash2,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Cover, useCoverUri } from '@/components/Cover';
import { Links, People, Related, Tags } from '@/components/SeriesExtras';
import { Sheet, SheetAction } from '@/components/Sheet';
import { ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Fade } from '@/components/ui/fade';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import type { ChapterItem, SeriesDetail } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useDownloads } from '@/lib/downloads';
import { readFraction } from '@/lib/library';
import { chapterDisplay, groupByVolume, mainCastFirst, publishedRange, scoreLabel, staffByName } from '@/lib/metadata';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { backgroundAlpha, useColors, useIsDark } from '@/lib/theme';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

function progressText(ch: ChapterItem): string | null {
  const p = ch.progress;
  if (!p) return null;
  if (p.completed) return 'Read';
  const pages = p.pages ?? ch.pages;
  return pages ? `Page ${p.page + 1} of ${pages}` : `Page ${p.page + 1}`;
}

function dateText(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-w-[88px] flex-1 gap-0.5 rounded-xl border border-border bg-card/70 px-3.5 py-2.5">
      <Text className="text-lg font-bold">{value}</Text>
      <Text className="text-xs text-muted-foreground">{label}</Text>
    </View>
  );
}

export default function SeriesScreen() {
  const c = useColors();
  const dark = useIsDark();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, handleError } = useSession();
  const downloads = useDownloads();
  const shelf = useShelf();
  const { data, error, loading, refreshing, reload, setData } = useApi(`series-${seriesId}`, (cl) => cl.series(seriesId));
  const blurred = useCoverUri(seriesId, data?.poster);
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<{ title: string; actions: SheetAction[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  type Row = { kind: 'volume'; key: string; label: string } | { kind: 'chapter'; key: string; ch: ChapterItem; first: boolean; last: boolean };
  const rows = useMemo(() => {
    const list = data?.chapter_list ?? [];
    const groups = groupByVolume(newestFirst ? [...list].reverse() : list);
    const out: Row[] = [];
    groups.forEach((g, gi) => {
      if (groups.length > 1) out.push({ kind: 'volume', key: `v-${gi}`, label: g.volume ? `Volume ${g.volume}` : 'No volume' });
      g.chapters.forEach((ch, i) => out.push({ kind: 'chapter', key: String(ch.id), ch, first: i === 0, last: i === g.chapters.length - 1 }));
    });
    return out;
  }, [data, newestFirst]);

  // the first look-up of artwork and details runs in the background on the server: ask again
  const pending = data?.metadata === 'pending';
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => void reload(), 30_000);
    return () => clearTimeout(t);
  }, [pending, reload]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;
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
  }

  function download(list: ChapterItem[]) {
    downloads.enqueue(
      client!,
      list.filter((ch) => downloads.stateOf(ch.id) === 'none').map((ch) => ({ chapterId: ch.id, label: ch.label, seriesTitle: s.title })),
    );
  }

  function chapterMenu(ch: ChapterItem) {
    const read = ch.progress?.completed;
    const actions: SheetAction[] = [
      read
        ? { label: 'Mark as unread', icon: EyeOff, onPress: () => void mark({ chapter_ids: [ch.id], read: false }) }
        : { label: 'Mark as read', icon: Check, onPress: () => void mark({ chapter_ids: [ch.id], read: true }), testID: 'mark-read' },
      {
        label: 'Mark this and earlier as read',
        icon: CheckCheck,
        onPress: () => void mark({ series_id: s.id, up_to: ch.number, read: true }),
        testID: 'mark-earlier',
      },
    ];
    if (downloads.supported) {
      const st = downloads.stateOf(ch.id);
      if (st === 'done') actions.push({ label: 'Remove download', icon: Trash2, destructive: true, onPress: () => void downloads.remove([ch.id]) });
      else if (st === 'none') actions.push({ label: 'Download', icon: Download, onPress: () => download([ch]) });
    }
    setMenu({ title: `${s.title} · ${ch.label}`, actions });
  }

  function seriesMenu() {
    const actions: SheetAction[] = [];
    if (typeof s.in_library === 'boolean') {
      actions.push(
        s.in_library
          ? { label: 'Remove from my library', icon: BookmarkCheck, onPress: () => void toggleLibrary() }
          : { label: 'Add to my library', icon: BookmarkPlus, onPress: () => void toggleLibrary() },
      );
    }
    actions.push(
      {
        label: 'Mark all as read',
        icon: CheckCheck,
        onPress: async () => {
          if (await confirm('Mark all as read?', `Every downloaded chapter of ${s.title}.`, 'Mark read')) void mark({ series_id: s.id, read: true });
        },
      },
      {
        label: 'Mark all as unread',
        icon: EyeOff,
        onPress: async () => {
          if (await confirm('Mark all as unread?', `Clears the reading progress of ${s.title}.`, 'Mark unread')) void mark({ series_id: s.id, read: false });
        },
      },
    );
    if (downloads.supported) {
      actions.push({ label: 'Download unread chapters', icon: Download, onPress: () => download(s.chapter_list.filter((ch) => !ch.progress?.completed)) });
      actions.push({ label: 'Download all chapters', icon: Download, onPress: () => download(s.chapter_list) });
    }
    setMenu({ title: s.title, actions });
  }

  const next = s.next;
  const nextLabel = next
    ? next.progress && !next.progress.completed && next.progress.page > 0
      ? `Continue ${next.label}`
      : s.read === 0
        ? `Start reading ${next.label}`
        : `Read ${next.label}`
    : null;
  const wide = width >= 760;
  const status = s.status !== 'unknown' ? s.status[0].toUpperCase() + s.status.slice(1) : null;
  const people = [...new Set([...s.authors, ...s.artists])];
  const score = scoreLabel({ score: s.score ?? null, rating: s.rating ?? null });
  const published = publishedRange({ start_date: s.start_date ?? null, end_date: s.end_date ?? null, status: s.status });
  const cast = mainCastFirst(s.characters).map((p) => ({ name: p.name, sub: p.role, person: p }));
  // without AniList the staff is just the authors and artists (no pictures), already shown under the title
  const staffList = staffByName(s.staff);
  const staff = staffList.some((x) => x.person.image)
    ? staffList.map((x) => ({ name: x.name, sub: x.roles.join(', ') || null, person: x.person }))
    : [];
  const altTitle = s.alt_titles.find((t) => t && t !== s.title);
  const shelfKnown = typeof s.in_library === 'boolean';

  const actionsRow = (
    <View className={cn('gap-2', wide ? 'flex-row flex-wrap' : 'w-full')}>
      {next && nextLabel ? (
        <Button
          testID="read-next"
          size="lg"
          title={nextLabel}
          icon={Play}
          onPress={() => router.push(`/read/${next.id}`)}
        />
      ) : s.chapters ? (
        <Button
          size="lg"
          variant="secondary"
          title="All read · read again"
          icon={CheckCheck}
          onPress={() => router.push(`/read/${s.chapter_list[0].id}`)}
        />
      ) : null}
      {shelfKnown ? (
        <Button
          testID="toggle-library"
          size="lg"
          variant={s.in_library ? 'secondary' : 'outline'}
          title={s.in_library ? 'In my library' : 'Add to library'}
          icon={s.in_library ? BookmarkCheck : BookmarkPlus}
          busy={shelf.pending === s.id}
          onPress={() => void toggleLibrary()}
        />
      ) : null}
    </View>
  );

  const header = (
    <View className="gap-6 pb-3">
      <View className={cn('gap-6', wide ? 'flex-row items-end' : 'items-center')}>
        <View className="overflow-hidden rounded-2xl border border-white/10 shadow-2xl shadow-black/50" style={{ width: wide ? 210 : 140 }}>
          <Cover seriesId={s.id} poster={s.poster} className="rounded-none" />
        </View>
        <View className={cn('min-w-0 gap-3', wide ? 'flex-1 pb-1' : 'w-full items-center')}>
          <View className={cn('flex-row flex-wrap gap-1.5', !wide && 'justify-center')}>
            {s.type ? <Badge variant="secondary" label={s.type} /> : null}
            {status ? <Badge variant={s.status === 'ongoing' ? 'success' : 'outline'} label={status} /> : null}
            {published ? <Badge variant="outline" label={published} /> : s.year ? <Badge variant="outline" label={s.year} /> : null}
            {score ? (
              <Badge variant="outline" testID="score">
                <Icon as={Star} size={11} className="text-primary" />
                <Text>{score}</Text>
              </Badge>
            ) : null}
            {s.adult ? <Badge variant="destructive" label="18+" /> : null}
          </View>
          <Text variant="h1" className={cn('text-[30px] leading-tight', !wide && 'text-center text-2xl')} testID="series-title">
            {s.title}
          </Text>
          {altTitle ? (
            <Text numberOfLines={1} className={cn('-mt-2 text-sm text-muted-foreground', !wide && 'text-center')}>
              {altTitle}
            </Text>
          ) : null}
          {people.length ? (
            <Text className={cn('text-sm text-muted-foreground', !wide && 'text-center')}>{people.join(' · ')}</Text>
          ) : null}
          {wide ? actionsRow : null}
        </View>
      </View>
      {!wide ? actionsRow : null}
      {shelf.error ? <Text className="text-sm text-destructive">{shelf.error}</Text> : null}

      <View className="flex-row flex-wrap gap-2">
        <Stat label={s.total_chapters > s.chapters ? `downloaded of ${s.total_chapters}` : 'chapters'} value={String(s.chapters)} />
        <Stat label="unread" value={String(s.unread)} />
        <Stat label="read" value={`${Math.round(readFraction(s) * 100)}%`} />
      </View>

      {s.description ? (
        <Pressable onPress={() => setExpanded(!expanded)} className="gap-1">
          <Text numberOfLines={expanded ? undefined : 4} className="text-[15px] leading-6 text-foreground/90">
            {s.description}
          </Text>
          <Text className="text-sm font-semibold text-primary">{expanded ? 'Show less' : 'Show more'}</Text>
        </Pressable>
      ) : null}

      <Tags tags={s.tags} genres={s.genres} />
      {pending ? <Text className="text-xs text-muted-foreground">Looking up artwork, cast and tags…</Text> : null}
      <People title="Characters" people={cast} testID="characters" />
      <People title="Staff" people={staff} testID="staff" />
      <Related relations={s.relations} />
      <Links links={s.links} />
      {notice ? <Text className="text-sm text-destructive">{notice}</Text> : null}

      <View className="mt-2 flex-row items-center gap-3">
        <Text variant="h3">Chapters</Text>
        <Badge variant="secondary" label={s.chapters} className="self-center" />
        {busy ? <ActivityIndicator color={c.accent} /> : null}
        <View className="flex-1" />
        <Button
          testID="sort-chapters"
          variant="ghost"
          size="sm"
          title={newestFirst ? 'Newest first' : 'Oldest first'}
          icon={newestFirst ? ArrowDownWideNarrow : ArrowUpNarrowWide}
          onPress={() => setNewestFirst(!newestFirst)}
        />
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      {s.banner || blurred.uri ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { height: wide ? 440 : 380 }]} testID={s.banner ? 'banner' : undefined}>
          {s.banner ? (
            <Image source={{ uri: client.imageUrl(s.banner), cacheKey: client.url(s.banner) }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <Image source={{ uri: blurred.uri!, cacheKey: blurred.cacheKey }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={50} />
          )}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: backgroundAlpha(dark, s.banner ? 0.35 : 0.7) }]} />
          <Fade color={(a) => backgroundAlpha(dark, a)} style={{ top: '25%' }} />
        </View>
      ) : null}
      <FlatList
        testID="chapters"
        data={rows}
        keyExtractor={(r) => r.key}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 64, paddingBottom: insets.bottom + 40, maxWidth: 1000, width: '100%', alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
        renderItem={({ item }) => {
          if (item.kind === 'volume') {
            return (
              <Text variant="label" className="mb-2 mt-4">
                {item.label}
              </Text>
            );
          }
          const { ch, first, last } = item;
          const read = ch.progress?.completed;
          const p = progressText(ch);
          const dl = downloads.supported ? downloads.stateOf(ch.id) : 'none';
          const inProgress = ch.progress && !read ? (ch.progress.page + 1) / (ch.progress.pages ?? ch.pages ?? 1) : 0;
          const date = dateText(ch.published_at);
          return (
            <View
              className={cn(
                'flex-row items-center gap-2 border-x border-border bg-card pl-4 pr-1.5',
                first && 'rounded-t-xl border-t',
                last ? 'rounded-b-xl border-b' : 'border-b border-b-border/60',
              )}>
              <Pressable
                testID={`chapter-${ch.id}`}
                role="link"
                onPress={() => router.push(`/read/${ch.id}`)}
                onLongPress={() => chapterMenu(ch)}
                className={cn('flex-1 flex-row items-center gap-3 py-3', Platform.select({ web: 'cursor-pointer' }))}>
                <View className={cn('h-2 w-2 rounded-full', read ? 'bg-transparent' : 'bg-primary')} />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text numberOfLines={1} className={cn('text-[15px]', read ? 'text-muted-foreground' : 'font-semibold')}>
                    {ch.label}
                    {chapterDisplay(ch) !== ch.label ? <Text className="font-normal text-muted-foreground"> · {ch.title}</Text> : null}
                  </Text>
                  <View className="flex-row items-center gap-2">
                    {p ? <Text className={cn('text-xs', read ? 'text-muted-foreground' : 'font-medium text-primary')}>{p}</Text> : null}
                    {p && date ? <Text className="text-xs text-muted-foreground">·</Text> : null}
                    {date ? <Text className="text-xs text-muted-foreground">{date}</Text> : null}
                  </View>
                  {inProgress > 0 ? <Progress value={inProgress} className="mt-1 h-1 w-32" /> : null}
                </View>
              </Pressable>
              {dl === 'done' ? <Icon as={CircleCheck} size={18} className="text-success" /> : null}
              {dl === 'downloading' || dl === 'queued' ? <ActivityIndicator size="small" color={c.accent} /> : null}
              <IconButton
                icon={Ellipsis}
                label={`Actions for ${ch.label}`}
                onPress={() => chapterMenu(ch)}
                testID={`chapter-menu-${ch.id}`}
                iconClassName="text-muted-foreground"
              />
            </View>
          );
        }}
      />
      <View className="absolute left-0 right-0 flex-row items-center justify-between px-3" style={{ top: insets.top + 10 }}>
        <IconButton icon={ArrowLeft} label="Back" onPress={back} variant="secondary" className="bg-background/70" testID="series-back" />
        <IconButton icon={EllipsisVertical} label="Series actions" onPress={seriesMenu} variant="secondary" className="bg-background/70" testID="series-menu" />
      </View>
      <Sheet title={menu?.title} actions={menu?.actions ?? null} onClose={() => setMenu(null)} />
    </View>
  );
}
