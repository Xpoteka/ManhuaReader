import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { Sheet, SheetAction } from '@/components/Sheet';
import { Button, ErrorView, Icon, IconButton, Loading, T } from '@/components/ui';
import type { ChapterItem, SeriesDetail } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useDownloads } from '@/lib/downloads';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';
import { useApi } from '@/lib/useApi';

function progressText(ch: ChapterItem): string | null {
  const p = ch.progress;
  if (!p) return null;
  if (p.completed) return 'Read';
  const pages = p.pages ?? ch.pages;
  return pages ? `Page ${p.page + 1} of ${pages}` : `Page ${p.page + 1}`;
}

export default function SeriesScreen() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, handleError } = useSession();
  const downloads = useDownloads();
  const { data, error, loading, refreshing, reload } = useApi(`series-${seriesId}`, (cl) => cl.series(seriesId));
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<{ title: string; actions: SheetAction[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const chapters = useMemo(() => {
    const list = data?.chapter_list ?? [];
    return newestFirst ? [...list].reverse() : list;
  }, [data, newestFirst]);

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
        ? { label: 'Mark as unread', icon: 'eye-off-outline', onPress: () => void mark({ chapter_ids: [ch.id], read: false }) }
        : { label: 'Mark as read', icon: 'check', onPress: () => void mark({ chapter_ids: [ch.id], read: true }), testID: 'mark-read' },
      {
        label: 'Mark this and earlier as read',
        icon: 'check-all',
        onPress: () => void mark({ series_id: s.id, up_to: ch.number, read: true }),
        testID: 'mark-earlier',
      },
    ];
    if (downloads.supported) {
      const st = downloads.stateOf(ch.id);
      if (st === 'done') actions.push({ label: 'Remove download', icon: 'delete-outline', destructive: true, onPress: () => void downloads.remove([ch.id]) });
      else if (st === 'none') actions.push({ label: 'Download', icon: 'download', onPress: () => download([ch]) });
    }
    setMenu({ title: `${s.title} · ${ch.label}`, actions });
  }

  function seriesMenu() {
    const actions: SheetAction[] = [
      {
        label: 'Mark all as read',
        icon: 'check-all',
        onPress: async () => {
          if (await confirm('Mark all as read?', `Every downloaded chapter of ${s.title}.`, 'Mark read')) void mark({ series_id: s.id, read: true });
        },
      },
      {
        label: 'Mark all as unread',
        icon: 'eye-off-outline',
        onPress: async () => {
          if (await confirm('Mark all as unread?', `Clears the reading progress of ${s.title}.`, 'Mark unread')) void mark({ series_id: s.id, read: false });
        },
      },
    ];
    if (downloads.supported) {
      actions.push({ label: 'Download unread chapters', icon: 'download-multiple', onPress: () => download(s.chapter_list.filter((ch) => !ch.progress?.completed)) });
      actions.push({ label: 'Download all chapters', icon: 'download', onPress: () => download(s.chapter_list) });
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
  const meta = [s.type, s.status !== 'unknown' ? s.status[0].toUpperCase() + s.status.slice(1) : null, s.year].filter(Boolean).join(' · ');

  const header = (
    <View style={{ gap: 14, paddingBottom: 8 }}>
      <View style={[styles.top, !wide && { flexDirection: 'column', alignItems: 'center' }]}>
        <Cover seriesId={s.id} style={{ width: wide ? 180 : 150 }} />
        <View style={{ flex: wide ? 1 : undefined, gap: 6, alignItems: wide ? 'flex-start' : 'center' }}>
          <T bold size={22} style={{ textAlign: wide ? 'left' : 'center' }} testID="series-title">
            {s.title}
          </T>
          {meta ? <T muted>{meta}</T> : null}
          {s.authors.length ? <T muted>{[...new Set([...s.authors, ...s.artists])].join(', ')}</T> : null}
          <T muted>
            {s.chapters} downloaded{s.total_chapters > s.chapters ? ` of ${s.total_chapters}` : ''} · {s.unread} unread
          </T>
          {s.genres.length ? (
            <View style={styles.genres}>
              {s.genres.slice(0, 8).map((g) => (
                <View key={g} style={[styles.genre, { backgroundColor: c.cardAlt }]}>
                  <T size={12}>{g}</T>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        {next && nextLabel ? (
          <Button testID="read-next" title={nextLabel} icon="play" onPress={() => router.push(`/read/${next.id}`)} style={{ flexGrow: 1 }} />
        ) : s.chapters ? (
          <Button title="All read" icon="check-all" kind="secondary" onPress={() => router.push(`/read/${s.chapter_list[0].id}`)} style={{ flexGrow: 1 }} />
        ) : null}
      </View>
      {s.description ? (
        <Pressable onPress={() => setExpanded(!expanded)}>
          <T numberOfLines={expanded ? undefined : 3} style={{ lineHeight: 21 }}>
            {s.description}
          </T>
          <T style={{ color: c.accent, marginTop: 2 }}>{expanded ? 'Less' : 'More'}</T>
        </Pressable>
      ) : null}
      {notice ? <T style={{ color: c.danger }}>{notice}</T> : null}
      <View style={styles.listHeader}>
        <T bold size={17}>Chapters</T>
        {busy ? <ActivityIndicator color={c.accent} /> : null}
        <Pressable onPress={() => setNewestFirst(!newestFirst)} style={styles.sort} accessibilityRole="button" testID="sort-chapters">
          <Icon name={newestFirst ? 'sort-descending' : 'sort-ascending'} size={18} color={c.muted} />
          <T muted>{newestFirst ? 'Newest first' : 'Oldest first'}</T>
        </Pressable>
      </View>
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: s.title,
          headerRight: () => <IconButton icon="dots-vertical" label="Series actions" onPress={seriesMenu} testID="series-menu" />,
        }}
      />
      <FlatList
        testID="chapters"
        data={chapters}
        keyExtractor={(ch) => String(ch.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: 16, maxWidth: 900, width: '100%', alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload(true)} tintColor={c.accent} />}
        renderItem={({ item: ch }) => {
          const read = ch.progress?.completed;
          const p = progressText(ch);
          const dl = downloads.supported ? downloads.stateOf(ch.id) : 'none';
          return (
            <View style={[styles.chapter, { borderColor: c.border }]}>
              <Pressable
                testID={`chapter-${ch.id}`}
                accessibilityRole="link"
                onPress={() => router.push(`/read/${ch.id}`)}
                onLongPress={() => chapterMenu(ch)}
                style={({ pressed }) => [{ flex: 1, paddingVertical: 12, opacity: pressed ? 0.6 : 1 }]}>
                  <T bold={!read} style={read ? { color: c.muted } : undefined}>
                    {ch.label}
                    {ch.title && ch.title !== ch.label ? <T muted> · {ch.title}</T> : null}
                  </T>
                  {p ? (
                    <T size={13} style={{ color: read ? c.muted : c.accent }}>
                      {p}
                    </T>
                  ) : null}
              </Pressable>
              {dl === 'done' ? <Icon name="download-circle" size={20} color={c.success} /> : null}
              {dl === 'downloading' || dl === 'queued' ? <ActivityIndicator size="small" color={c.accent} /> : null}
              <IconButton icon="dots-horizontal" label={`Actions for ${ch.label}`} color={c.muted} onPress={() => chapterMenu(ch)} testID={`chapter-menu-${ch.id}`} />
            </View>
          );
        }}
      />
      <Sheet title={menu?.title} actions={menu?.actions ?? null} onClose={() => setMenu(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', gap: 18, alignItems: 'flex-start' },
  genres: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  genre: { borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 3 },
  actions: { flexDirection: 'row', gap: 10 },
  listHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto', padding: 4 },
  chapter: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
