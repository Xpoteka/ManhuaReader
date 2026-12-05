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
  Trash2,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Cover, useCoverUri } from '@/components/Cover';
import { Sheet, SheetAction } from '@/components/Sheet';
import { ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import type { ChapterItem, SeriesDetail } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useDownloads } from '@/lib/downloads';
import { readFraction } from '@/lib/library';
import { useSession } from '@/lib/session';
import { useShelf } from '@/lib/shelf';
import { useColors } from '@/lib/theme';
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
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, handleError } = useSession();
  const downloads = useDownloads();
  const shelf = useShelf();
  const backdrop = useCoverUri(seriesId);
  const { data, error, loading, refreshing, reload, setData } = useApi(`series-${seriesId}`, (cl) => cl.series(seriesId));
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<{ title: string; actions: SheetAction[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const chapters = useMemo(() => {
    const list = data?.chapter_list ?? [];
    return newestFirst ? [...list].reverse() : list;
  }, [data, newestFirst]);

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
  const shelfKnown = typeof s.in_library === 'boolean';

  const actionsRow = (
    <View className={cn('flex-row flex-wrap gap-2', !wide && 'w-full')}>
      {next && nextLabel ? (
        <Button
          testID="read-next"
          size="lg"
          title={nextLabel}
          icon={Play}
          onPress={() => router.push(`/read/${next.id}`)}
          className={cn(!wide && 'flex-1')}
        />
      ) : s.chapters ? (
        <Button
          size="lg"
          variant="secondary"
          title="All read · read again"
          icon={CheckCheck}
          onPress={() => router.push(`/read/${s.chapter_list[0].id}`)}
          className={cn(!wide && 'flex-1')}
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
        <View className="overflow-hidden rounded-2xl border border-white/10 shadow-2xl shadow-black/50" style={{ width: wide ? 210 : 160 }}>
          <Cover seriesId={s.id} className="rounded-none" />
        </View>
        <View className={cn('min-w-0 gap-3', wide ? 'flex-1 pb-1' : 'w-full items-center')}>
          <View className={cn('flex-row flex-wrap gap-1.5', !wide && 'justify-center')}>
            {s.type ? <Badge variant="secondary" label={s.type} /> : null}
            {status ? <Badge variant={s.status === 'ongoing' ? 'success' : 'outline'} label={status} /> : null}
            {s.year ? <Badge variant="outline" label={s.year} /> : null}
            {s.adult ? <Badge variant="destructive" label="18+" /> : null}
          </View>
          <Text variant="h1" className={cn('text-[30px] leading-tight', !wide && 'text-center text-2xl')} testID="series-title">
            {s.title}
          </Text>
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

      {s.genres.length ? (
        <View className="flex-row flex-wrap gap-1.5">
          {s.genres.map((g) => (
            <Badge key={g} variant="secondary" label={g} className="px-2.5 py-1" />
          ))}
        </View>
      ) : null}
      {notice ? <Text className="text-sm text-destructive">{notice}</Text> : null}

      <View className="mt-2 flex-row items-center gap-3">
        <Text variant="h3">Chapters</Text>
        <Badge variant="secondary" label={s.chapters} />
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
      {backdrop.uri ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { height: wide ? 420 : 360 }]}>
          <Image source={{ uri: backdrop.uri, cacheKey: backdrop.cacheKey }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} />
          <View className="absolute inset-0 bg-background/75" />
          <View className="absolute bottom-0 left-0 right-0 h-1/2 bg-background/60" />
          <View className="absolute bottom-0 left-0 right-0 h-1/4 bg-background/80" />
        </View>
      ) : null}
      <FlatList
        testID="chapters"
        data={chapters}
        keyExtractor={(ch) => String(ch.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 64, paddingBottom: insets.bottom + 40, maxWidth: 1000, width: '100%', alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
        renderItem={({ item: ch, index }) => {
          const read = ch.progress?.completed;
          const p = progressText(ch);
          const dl = downloads.supported ? downloads.stateOf(ch.id) : 'none';
          const inProgress = ch.progress && !read ? (ch.progress.page + 1) / (ch.progress.pages ?? ch.pages ?? 1) : 0;
          const date = dateText(ch.published_at);
          const first = index === 0;
          const last = index === chapters.length - 1;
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
                    {ch.title && ch.title !== ch.label ? <Text className="font-normal text-muted-foreground"> · {ch.title}</Text> : null}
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
