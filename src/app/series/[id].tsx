/**
 * A series: a top bar with Back and the menu, the SeriesHeader (banner, cover, title, facts, the library
 * Seal), the Obi that opens the next page, then two tabs: the chapters by volume (first), and About (what it
 * is about, tags, rating, "Keep on this device", cast, staff, related series, links, details).
 */
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { Cover, useCoverUri } from '@/domains/series/components/Cover';
import { SavingBand } from '@/domains/reader/components/DeviceSheet';
import { placeIn } from '@/domains/series/components/SeriesCard';
import { SeriesAbout } from '@/domains/series/components/SeriesAbout';
import { MatchSheet, ScraperLine } from '@/domains/series/components/SeriesAdmin';
import { Sheet, SheetAction, useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { Obi } from '@/shared/ui/molecules/obi';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { UnreadDot } from '@/shared/ui/atoms/stamp';
import { Text } from '@/shared/ui/atoms/text';
import { DotRow, ToneFade } from '@/shared/ui/atoms/tone';
import type { ChapterItem, SeriesDetail } from '@/domains/series/model/types';
import type { ListStatus } from '@/domains/lists/model/types';
import { useDownloadsActions, useDownloadsStatus } from '@/domains/reader/hooks/downloads';
import { MY_STATUSES, myStatusLabel } from '@/domains/library/model/library';
import { chapterDisplay, publishedRange, scoreLabel, volumeLabel } from '@/domains/series/model/metadata';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';
import { useShelf } from '@/domains/library/hooks/shelf';
import { useColors } from '@/shared/lib/theme';
import { useApi } from '@/shared/api/useApi';
import { shortDate } from '@/shared/lib/dates';
import { cn } from '@/shared/lib/utils';
import { useCountOpen } from '@/domains/series/hooks/opened';
import { t, tn } from '@/shared/i18n/i18n';

/** "page 9 of 24" for a chapter being read, or null. */
function placeText(ch: ChapterItem): string | null {
  const p = ch.progress;
  if (!p || p.completed || (p.page === 0 && !p.pages)) return null;
  const pages = p.pages ?? ch.pages;
  return pages ? t('page {n} of {pages}', { n: p.page + 1, pages }) : t('page {n}', { n: p.page + 1 });
}

/** Memoised chapter row so toggling top-bar chrome or unrelated screen state doesn't redraw 50+ chapter rows. */
const ChapterRow = memo(function ChapterRow({
  ch,
  dl,
  wide,
  pad,
  toneColor,
  onMenu,
}: {
  ch: ChapterItem;
  dl: 'none' | 'queued' | 'downloading' | 'done';
  wide: boolean;
  pad: number;
  toneColor: string;
  onMenu: (ch: ChapterItem) => void;
}) {
  const read = !!ch.progress?.completed;
  const place = placeText(ch);
  const isCurrent = !!place;
  const date = shortDate(ch.published_at);
  const named = !!ch.title && ch.title !== ch.label; // phones put the name on its own line
  return (
    <View style={{ paddingHorizontal: pad }}>
      <View
        className={cn(
          'min-h-[60px] flex-row items-center gap-3 py-2.5 pl-2 pr-1',
          isCurrent ? 'rounded-md bg-seal-wash' : 'border-b-hairline border-border',
        )}>
        <Pressable
          testID={`chapter-${ch.id}`}
          role="link"
          accessibilityLabel={read ? t('{chapter}, read', { chapter: chapterDisplay(ch) }) : chapterDisplay(ch)}
          onPress={() => router.push(`/read/${ch.id}`)}
          onLongPress={() => onMenu(ch)}
          className={cn('min-w-0 flex-1 flex-row items-center gap-3', Platform.select({ web: 'cursor-pointer' }))}>
          <View className="w-3.5 items-center">{read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}</View>
          <View className="min-w-0 shrink gap-0.5">
            <Text numberOfLines={1} variant={read ? 'ui' : 'ui-strong'} className={read ? 'text-muted-foreground' : ''}>
              {ch.label}
              {wide && named ? (
                <Text variant="ui" className="text-muted-foreground">
                  {' '}
                  {ch.title}
                </Text>
              ) : null}
            </Text>
            {!wide && named ? (
              <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                {ch.title}
              </Text>
            ) : null}
            {place ? (
              <Text variant="caption-strong" className="text-seal-ink">
                {place}
              </Text>
            ) : null}
          </View>
          <View className="relative h-1.5 min-w-4 flex-1">
            <DotRow color={toneColor} />
          </View>
          {date ? (
            <Text variant="caption" className="text-muted-foreground">
              {date}
            </Text>
          ) : null}
        </Pressable>
        {dl === 'done' ? <Icon name="downloaded" size={16} className="text-success" /> : null}
        {dl === 'downloading' ? <Loader className="bg-muted-foreground" label={t('Saving')} /> : null}
        {dl === 'queued' ? <View className="h-1.5 w-1.5 rounded-full bg-muted-foreground" accessibilityLabel={t('Waiting to save')} /> : null}
        <IconButton
          icon="more"
          size="sm"
          className="h-9 w-9 px-0"
          label={t('Actions for {label}', { label: ch.label })}
          onPress={() => onMenu(ch)}
          testID={`chapter-menu-${ch.id}`}
        />
      </View>
    </View>
  );
});

type Row =
  | { kind: 'tabs' | 'about' | 'scraper' | 'empty'; key: string }
  | { kind: 'volume'; key: string; label: string }
  | { kind: 'chapter'; key: string; ch: ChapterItem };

type Tab = 'chapters' | 'about';

export default function SeriesScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, handleError, account } = useSession();
  useCountOpen('series', seriesId);
  const downloadsStatus = useDownloadsStatus();
  const downloadsActions = useDownloadsActions();
  const downloads = { ...downloadsStatus, ...downloadsActions };
  const { prefs, update } = usePrefs();
  const shelf = useShelf();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const { data, error, loading, refreshing, reload, setData } = useApi(`series-${seriesId}`, (cl) => cl.series(seriesId));
  const art = useCoverUri(seriesId, data?.poster, width < 768 ? 'l' : null);
  const [newestFirst, setNewestFirst] = useState(true);
  const [tab, setTab] = useState<Tab>('chapters');
  const [scrolled, setScrolled] = useState(false);
  const listRef = useRef<FlatList<Row>>(null);
  const scrollY = useRef(0);
  const headerH = useRef(0);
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

  // Sizes: phones get a taller banner than before (the bar no longer sits on it) and more room around everything.
  const wide = width >= 760;
  // Wide: one centred column, as wide as the chapter list (936 at most), with 32 at the least on each side.
  const pad = wide ? Math.max(32, (width - 936) / 2) : 20;
  const bannerH = wide ? 240 : 176;
  const coverW = wide ? 176 : 116;
  const overlap = wide ? 132 : 96; // how far the cover reaches up into the banner
  // The bar shows the series title once the page's own title has scrolled away.
  const titleGone = wide ? bannerH + 70 : bannerH - overlap + coverW * 1.5 + 60;

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      scrollY.current = y;
      const gone = y > titleGone;
      setScrolled((was) => (was === gone ? was : gone));
    },
    [titleGone],
  );

  const menuRef = useRef<(ch: ChapterItem) => void>(() => {});
  const onChapterMenu = useCallback((ch: ChapterItem) => menuRef.current(ch), []);

  useEffect(() => {
    if (!data || !client) return;
    const s = data;
    menuRef.current = (ch: ChapterItem) => {
      const read = ch.progress?.completed;
      const runMark = async (body: Parameters<NonNullable<typeof client>['mark']>[0]) => {
        setBusy(true);
        try {
          await client.mark(body);
          await reload();
        } catch (e) {
          setNotice(handleError(e));
        } finally {
          setBusy(false);
        }
      };
      const actions: SheetAction[] = [
        read
          ? {
              label: t('Mark as unread'),
              icon: 'eye-off',
              onPress: () => void runMark({ chapter_ids: [ch.id], read: false }),
              testID: 'mark-unread',
            }
          : {
              label: t('Mark as read'),
              icon: 'check',
              onPress: () => void runMark({ chapter_ids: [ch.id], read: true }),
              testID: 'mark-read',
            },
        {
          label: t('Mark this and earlier as read'),
          icon: 'check-all',
          onPress: () => void runMark({ series_id: s.id, up_to: ch.number, read: true }),
          testID: 'mark-earlier',
        },
      ];
      if (downloads.supported) {
        const st = downloads.stateOf(ch.id);
        if (st === 'done')
          actions.push({
            label: t('Remove from this device'),
            icon: 'trash',
            destructive: true,
            onPress: () => void downloads.remove([ch.id]),
          });
        else if (st === 'none')
          actions.push({
            label: t('Save to this device'),
            icon: 'download',
            onPress: () =>
              downloads.enqueue(client, [{ chapterId: ch.id, label: ch.label, seriesTitle: s.title }]),
          });
      }
      setMenu({ title: `${s.title}, ${ch.label}`, actions });
    };
  });

  // A new tab starts at its top: when the tabs are stuck under the bar, scroll back to where they stick.
  const switchTab = useCallback((t: Tab) => {
    setTab(t);
    const top = headerH.current;
    if (top && scrollY.current > top) requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: top, animated: false }));
  }, []);

  if (loading) return <Loading label={t('Opening the series')} />;
  if (error && !data) return <ErrorView title={t('The series did not load')} message={error} onRetry={() => reload()} />;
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
    const was = s.my_status ?? null;
    // the server says the same: Reading once a chapter is read, else Plan to read (Completed shows after reload)
    setData((cur) => (cur ? { ...cur, in_library: want, my_status: want ? (cur.read > 0 ? 'reading' : 'planning') : null } : cur));
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) setData((cur) => (cur ? { ...cur, in_library: !want, my_status: was } : cur));
    else say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
  }

  /** The reader's own status, picked from the menu. */
  function pickStatus() {
    setMenu({
      title: t('My status'),
      actions: MY_STATUSES.map((o) => ({
        label: o.value === s.my_status ? t('{label} (now)', { label: o.label }) : o.label,
        icon: o.value === s.my_status ? 'check' : o.icon,
        testID: `my-status-${o.value}`,
        onPress: () => void setStatus(o.value),
      })),
    });
  }

  async function setStatus(status: ListStatus) {
    const was = { in_library: s.in_library, my_status: s.my_status ?? null };
    setData((cur) => (cur ? { ...cur, in_library: true, my_status: status } : cur));
    try {
      await client!.setMyStatus(s.id, status);
      say(t('Marked {myStatusLabel}.', { myStatusLabel: myStatusLabel(status) }));
    } catch (e) {
      setData((cur) => (cur ? { ...cur, ...was } : cur));
      setNotice(handleError(e));
    }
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

  const current = s.next && s.next.progress && !s.next.progress.completed ? s.next : null;

  function seriesMenu() {
    const actions: SheetAction[] = [
      {
        label: t('Mark all as read'),
        icon: 'check-all',
        testID: 'mark-all-read',
        onPress: async () => {
          const place = current ? t(' Your place in {label} is cleared.', { label: current.label }) : '';
          if (
            await ask({
              title: t('Mark all as read?'),
              text: t('Every chapter of {title} on the server.{place}', { title: s.title, place }),
              ok: t('Mark read'),
            })
          )
            void mark({ series_id: s.id, read: true });
        },
      },
      {
        label: t('Mark all as unread'),
        icon: 'eye-off',
        testID: 'mark-all-unread',
        onPress: async () => {
          if (
            await ask({
              title: t('Mark all as unread?'),
              text: t('Your progress in {title} is cleared.', { title: s.title }),
              ok: t('Mark unread'),
            })
          )
            void mark({ series_id: s.id, read: false });
        },
      },
    ];
    if (downloads.supported) {
      actions.push({
        label: t('Save unread chapters to this device'),
        icon: 'download',
        onPress: () => save(s.chapter_list.filter((ch) => !ch.progress?.completed)),
      });
      actions.push({
        label: t('Save all chapters to this device'),
        icon: 'download',
        onPress: () => save(s.chapter_list),
      });
    }
    actions.push(
      s.in_library
        ? {
            label: t('Remove from my library'),
            icon: 'close',
            destructive: true,
            testID: 'remove-from-library',
            onPress: () => void toggleLibrary(),
          }
        : {
            label: t('Add to my library'),
            icon: 'plus',
            testID: 'add-to-library',
            onPress: () => void toggleLibrary(),
          },
    );
    if (account?.role === 'admin') {
      actions.push({
        label: t('Fix match and 18+'),
        icon: 'search',
        testID: 'fix-match',
        onPress: () => setMatching(true),
      });
    }
    setMenu({ title: s.title, actions });
  }

  const next = s.next;
  const obi = next
    ? {
        label: placeIn(current) ? t('Continue {label}', { label: next.label }) : s.read === 0 ? t('Start reading {label}', { label: next.label }) : t('Read {label}', { label: next.label }),
        meta: placeIn(current) ?? (s.read === 0 ? tn('{n} chapters', s.chapters) : undefined),
      }
    : null;
  const status = s.status && s.status !== 'unknown' ? t(s.status[0].toUpperCase() + s.status.slice(1)) : null;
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
  const altTitle = s.alt_titles.find((t) => t && t !== s.title);
  const savedHere = Object.values(downloads.index).filter((e) => e.seriesId === s.id);
  const savedBytes = savedHere.reduce((n, e) => n + e.bytes, 0);
  const bannerUri = s.banner ? client.imageUrl(s.banner) : art.uri;

  const titleBlock = (
    <View className="gap-1.5">
      <Text variant={wide ? 'title-xl' : 'title'} testID="series-title">
        {s.title}
      </Text>
      {altTitle ? (
        <Text numberOfLines={1} variant="muted">
          {altTitle}
        </Text>
      ) : null}
      {people.length ? (
        <Text variant="muted" numberOfLines={2}>
          {people.join(', ')}
        </Text>
      ) : null}
    </View>
  );

  const badges = (
    <View className="flex-row flex-wrap gap-1.5">
      {s.type ? <Badge label={t(s.type)} /> : null}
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
  );

  const libraryRow = (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
        {typeof s.in_library === 'boolean' ? (
          <Button
            testID="toggle-library"
            variant="outline"
            size="sm"
            busy={shelf.pending === s.id}
            onPress={() => void toggleLibrary()}
            accessibilityLabel={s.in_library ? t('{title} is in my library. Remove it', { title: s.title }) : t('Add {title} to my library', { title: s.title })}>
            {s.in_library ? <SealMark size={18} flat className="border-0" /> : <Icon name="plus" size={16} />}
            <Text>{s.in_library ? t('In my library') : t('Add to library')}</Text>
          </Button>
        ) : null}
        {s.in_library && s.my_status ? (
          <Button
            testID="my-status"
            variant="outline"
            size="sm"
            onPress={pickStatus}
            accessibilityLabel={t('My status: {myStatusLabel}. Change it', { myStatusLabel: myStatusLabel(s.my_status) })}>
            <Icon name={MY_STATUSES.find((o) => o.value === s.my_status)?.icon ?? 'clock'} size={16} />
            <Text>{myStatusLabel(s.my_status)}</Text>
            <Icon name="chevron" size={14} className="text-muted-foreground" style={{ transform: [{ rotate: '90deg' }] }} />
          </Button>
        ) : null}
        <Text variant="caption" className="text-muted-foreground" testID="series-facts">
          {s.total_chapters > s.chapters ? tn('{n} of {total} chapters', s.chapters, { total: s.total_chapters }) : tn('{n} chapters', s.chapters)}, {tn('{n} unread', s.unread)}
        </Text>
      </View>
      {shelf.error ? (
        <Text variant="ui" className="text-destructive">
          {shelf.error}
        </Text>
      ) : null}
    </View>
  );

  // SeriesHeader. The banner is shown whole: Back and the menu live in the bar above it, never on the art.
  // The cover reaches up into the banner; what stands beside it starts below the banner, so nothing sits on the artwork.
  const header = (
    <View testID="series-header" onLayout={(e) => (headerH.current = e.nativeEvent.layout.height)}>
      <View style={{ height: bannerH }} className="overflow-hidden bg-muted" testID={s.banner ? 'banner' : undefined}>
        {bannerUri ? (
          <Image
            source={{
              uri: bannerUri,
              cacheKey: s.banner ? client.url(s.banner) : art.cacheKey,
            }}
            decodeFormat={Platform.OS === 'android' ? 'rgb' : undefined}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : null}
        <ToneFade color={c.bg} />
      </View>
      <View
        className="flex-row"
        style={{
          marginTop: -overlap,
          paddingHorizontal: pad,
          gap: wide ? 28 : 16,
        }}>
        <Cover seriesId={s.id} poster={s.poster} title={s.title} style={{ width: coverW }} />
        <View
          className="min-w-0 flex-1"
          style={{
            paddingTop: overlap + (wide ? 20 : 14),
            gap: wide ? 16 : 10,
          }}>
          {wide ? titleBlock : null}
          {badges}
          {wide ? libraryRow : null}
        </View>
      </View>
      {!wide ? (
        <View className="gap-5 pt-6" style={{ paddingHorizontal: pad }}>
          {titleBlock}
          {libraryRow}
        </View>
      ) : null}
      {notice ? (
        <Text variant="ui" className="pt-4 text-destructive" style={{ paddingHorizontal: pad }}>
          {notice}
        </Text>
      ) : null}
      {obi ? (
        <Obi
          testID="read-next"
          label={obi.label}
          meta={obi.meta}
          flush
          className="mt-7"
          style={{ paddingHorizontal: pad }}
          onPress={() => router.push(`/read/${next!.id}`)}
        />
      ) : s.chapters ? (
        <View className="mt-7" style={{ paddingHorizontal: pad }}>
          <Obi testID="read-again" quiet label={t('All read. Read again')} onPress={() => router.push(`/read/${s.chapter_list[0].id}`)} />
        </View>
      ) : null}
    </View>
  );

  // The two parts of the page, in a bar that stays under the top bar while the page scrolls.
  const tabs = (
    <View className="bg-background" style={{ paddingHorizontal: pad }}>
      <View className="flex-row items-center gap-3 border-b-hairline border-border pb-3 pt-5">
        <Segmented
          value={tab}
          onChange={switchTab}
          label={t('Chapters or about the series')}
          options={[
            { value: 'chapters', label: t('Chapters'), testID: 'tab-chapters' },
            { value: 'about', label: t('series::About'), testID: 'tab-about' },
          ]}
        />
        {busy ? <Loader /> : null}
        <View className="flex-1" />
        {tab === 'chapters' && s.chapters > 1 ? (
          <Button
            testID="sort-chapters"
            variant="ghost"
            size="sm"
            title={newestFirst ? t('Newest first') : t('Oldest first')}
            icon={newestFirst ? 'sort-down' : 'sort-up'}
            onPress={() => setNewestFirst(!newestFirst)}
          />
        ) : null}
      </View>
    </View>
  );

  const items: Row[] =
    tab === 'about'
      ? [
          { kind: 'tabs', key: 'tabs' },
          { kind: 'about', key: 'about' },
        ]
      : [{ kind: 'tabs', key: 'tabs' }, { kind: 'scraper', key: 'scraper' }, ...(rows.length ? rows : [{ kind: 'empty', key: 'empty' } as Row])];

  return (
    <View className="flex-1 bg-background">
      {/* The top bar: on the page's own paper, above the banner, so it never covers the artwork. */}
      <View style={{ paddingTop: insets.top }} className={cn('z-10 bg-background', scrolled && 'border-b-hairline border-border')}>
        <View className="h-14 flex-row items-center gap-3" style={{ paddingHorizontal: wide ? 20 : 12 }}>
          <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="series-back" />
          <View className="min-w-0 flex-1">
            {scrolled ? (
              <Text variant="subheading" numberOfLines={1} className={wide ? 'text-center' : ''} testID="series-bar-title">
                {s.title}
              </Text>
            ) : null}
          </View>
          <IconButton icon="more-vertical" label={t('Series actions')} onPress={seriesMenu} variant="outline" testID="series-menu" />
        </View>
      </View>
      <PullToRefresh refreshing={refreshing} onRefresh={() => reload(true)}>
        <FlatList
          ref={listRef}
          testID="chapters"
          data={items}
          keyExtractor={(r) => r.key}
          ListHeaderComponent={header}
          stickyHeaderIndices={[1]}
          // a long series has hundreds of chapters: draw a few screens of them at a time (1.11.0)
          initialNumToRender={14}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          onScroll={onScroll}
          scrollEventThrottle={32}
          contentContainerStyle={{ paddingBottom: insets.bottom + 96 + miniSpace }}
          renderItem={({ item }) => {
            const inner = { paddingHorizontal: pad } as const;
            if (item.kind === 'tabs') return tabs;
            if (item.kind === 'about')
              return (
                <View style={inner}>
                  <SeriesAbout
                    s={s}
                    wide={wide}
                    pending={pending}
                    keep={{
                      supported: downloads.supported,
                      kept,
                      saved: savedHere.length,
                      bytes: savedBytes,
                      onChange: (v) => update({ keep: { ...prefs.keep, [String(s.id)]: v } }),
                    }}
                  />
                </View>
              );
            if (item.kind === 'scraper')
              return (
                <View style={inner} className="pt-3">
                  <ScraperLine seriesId={s.id} />
                </View>
              );
            if (item.kind === 'empty')
              return (
                <View style={inner} className="py-10">
                  <Text variant="muted" className="text-center">{t('No chapters in the library yet.')}</Text>
                </View>
              );
            if (item.kind === 'volume') {
              return (
                <View style={inner} className="mb-1 mt-6">
                  <CaptionBox>{item.label}</CaptionBox>
                </View>
              );
            }
            if (item.kind !== 'chapter') return null;
            const dl = downloads.supported ? downloads.stateOf(item.ch.id) : 'none';
            return <ChapterRow ch={item.ch} dl={dl} wide={wide} pad={pad} toneColor={c.tone} onMenu={onChapterMenu} />;
          }}
        />
      </PullToRefresh>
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
