/**
 * A series: a top bar with Back and the menu, the SeriesHeader (banner, cover, title, facts, the library
 * Seal), the Obi that opens the next page, then two tabs: the chapters by volume (first), and About (what it
 * is about, tags, rating, "Keep on this device", cast, staff, related series, links, details).
 */
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { Cover, useCoverUri } from '@/domains/series/components/Cover';
import { SavingBand } from '@/domains/reader/components/DeviceSheet';
import { placeIn } from '@/domains/series/components/SeriesCard';
import { SeriesAbout } from '@/domains/series/components/SeriesAbout';
import { MatchSheet, ScraperLine } from '@/domains/series/components/SeriesAdmin';
import { Sheet, SheetAction, useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Skeleton } from '@/shared/ui/atoms/misc';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { IconButton } from '@/shared/ui/molecules/button';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Obi } from '@/shared/ui/molecules/obi';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Text } from '@/shared/ui/atoms/text';
import { ToneFade } from '@/shared/ui/atoms/tone';
import type { ChapterItem, SeriesDetail } from '@/domains/series/model/types';
import { useDownloadsActions, useDownloadsStatus } from '@/domains/reader/hooks/downloads';
import { loadSeries, useWithPlaces } from '@/domains/reader/hooks/usePlaces';
import { MY_STATUSES } from '@/domains/library/model/library';
import { chapterHeadings } from '@/domains/series/model/metadata';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';
import { useShelf } from '@/domains/library/hooks/shelf';
import { stockFor, useColors } from '@/shared/lib/theme';
import { useShown } from '@/shared/lib/useShown';
import { useApi } from '@/shared/api/useApi';
import { cn } from '@/shared/lib/utils';
import { useCountOpen } from '@/domains/series/hooks/opened';
import { useSeriesActions } from '@/domains/series/hooks/useSeriesActions';
import { useSavedSeries, useSlow, useWhenBackOnline } from '@/domains/reader/hooks/useSavedSeries';
import { useWarmNext } from '@/domains/reader/hooks/useWarmChapter';
import { knownSeries, seriesFromCard } from '@/domains/series/services/known';
import { JumpSheet } from '@/domains/series/components/JumpSheet';
import { ChapterRow } from '@/domains/series/components/ChapterRow';
import { SeriesBadges, SeriesLibraryRow, SeriesTabs, SeriesTitleBlock, type SeriesTab } from '@/domains/series/components/SeriesHeading';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

type Row =
  | { kind: 'tabs' | 'about' | 'scraper' | 'offline' | 'empty' | 'waiting'; key: string }
  | { kind: 'volume'; key: string; label: string }
  | { kind: 'chapter'; key: string; ch: ChapterItem };

type Tab = SeriesTab;

/** From this many chapters on, the list has a way to one of them (a few screens on a phone). */
const LONG_LIST = 25;
/** How long the chapter jumped to stands out (ms). */
const FOUND_MS = 2_500;

export default function SeriesScreen() {
  const language = useLanguageStamp(); // texts made in a useMemo follow it
  const c = useColors();
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const seriesId = Number(id);
  const { client, account, handleError } = useSession();
  useCountOpen('series', seriesId);
  const downloadsStatus = useDownloadsStatus();
  const downloadsActions = useDownloadsActions();
  const downloads = { ...downloadsStatus, ...downloadsActions };
  const { prefs, update } = usePrefs();
  const shelf = useShelf();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const { data: answer, error, loading, refreshing, cutOff, reload, setData } = useApi(`series-${seriesId}`, (cl) => loadSeries(cl, seriesId));
  // no connection and never opened here before: the page the saved chapters make (1.47.0), also while a
  // request that will fail is still trying (1.49.0)
  const slow = useSlow(!answer && !cutOff);
  const saved = useSavedSeries(seriesId, downloadsStatus.index, !answer && (cutOff || slow));
  const loaded = answer ?? saved;
  useWhenBackOnline(() => void reload());
  // a chapter just read shows as read at once, before the server has answered (1.43.2)
  const data = useWithPlaces(loaded);
  // until it is here: the page as the list it was opened from knows it (1.46.0)
  const card = useMemo(() => (loaded ? null : knownSeries(client, seriesId)), [loaded, client, seriesId]);
  const known = useMemo(() => (card ? seriesFromCard(card) : null), [card]);
  const waiting = !data && !!known;
  useShown('series', !!data || waiting);
  useShown('series, all of it', !!data);
  useWarmNext((data ?? known)?.next?.id);
  const art = useCoverUri(seriesId, (data ?? known)?.poster, width < 768 ? 'l' : null);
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
  const [matching, setMatching] = useState(false);
  const jumpTries = useRef(0);
  const [jumping, setJumping] = useState(false);
  const [found, setFound] = useState<number | null>(null);
  useEffect(() => {
    if (found === null) return;
    const timer = setTimeout(() => setFound(null), FOUND_MS);
    return () => clearTimeout(timer);
  }, [found]);
  const savedCount = Object.values(downloads.index).filter((e) => e.seriesId === seriesId).length;
  // only the app can save chapters: in the browser there is nothing to tell apart
  const offline = cutOff && downloads.supported;
  const sayAway = useCallback(() => say(t('Not saved on this device. It opens when you are connected again.')), [say]);
  const kept = !!prefs.keep[String(seriesId)];
  const { busy, notice, mark, toggleLibrary, setStatus } = useSeriesActions({ data, setData, reload, shelf, say, ask });

  const rows = useMemo(() => {
    void language; // its texts follow it
    const list = data?.chapter_list ?? [];
    const out: Row[] = [];
    const ordered = newestFirst ? [...list].reverse() : list;
    const headings = chapterHeadings(ordered);
    for (const ch of ordered) {
      const heading = headings.get(ch.id);
      if (heading) out.push({ kind: 'volume', key: `v-${ch.id}`, label: heading });
      out.push({ kind: 'chapter', key: String(ch.id), ch });
    }
    return out;
  }, [data, newestFirst, language]);

  // the first look-up of artwork and details runs in the background on the server: ask again
  const pending = data?.metadata === 'pending';
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => void reload(), 30_000);
    return () => clearTimeout(t);
  }, [pending, reload]);

  // Keep on this device: unread chapters not on the device yet are saved when the series opens.
  useEffect(() => {
    if (!kept || !data || !client || !downloads.supported || cutOff) return;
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
  }, [kept, data, client, cutOff]);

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
      const actions: SheetAction[] = [
        read
          ? {
              label: t('Mark as unread'),
              icon: 'eye-off',
              onPress: () => void mark({ chapter_ids: [ch.id], read: false }),
              testID: 'mark-unread',
            }
          : {
              label: t('Mark as read'),
              icon: 'check',
              onPress: () => void mark({ chapter_ids: [ch.id], read: true }),
              testID: 'mark-read',
            },
        {
          label: t('Mark this and earlier as read'),
          icon: 'check-all',
          onPress: () => void mark({ series_id: s.id, up_to: ch.number, read: true }),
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
      if (account?.role === 'admin')
        actions.push({
          label: ch.aside ? t('Move to the main story') : t('Move to the side stories'),
          icon: 'rows',
          testID: 'chapter-side',
          onPress: () =>
            void client
              .setChapterSide(ch.id, !ch.aside)
              .then(() => reload())
              .catch((e: unknown) => say(handleError(e))),
        });
      setMenu({ title: `${s.title}, ${ch.label}`, actions });
    };
  });

  // A new tab starts at its top: when the tabs are stuck under the bar, scroll back to where they stick.
  const switchTab = useCallback((t: Tab) => {
    setTab(t);
    const top = headerH.current;
    if (top && scrollY.current > top) requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: top, animated: false }));
  }, []);

  if (loading && !known) return <Loading label={t('Opening the series')} />;
  if (error && !data && savedCount && cutOff) return <Loading label={t('Opening the series')} />;
  if (error && !data) return <ErrorView title={t('The series did not load')} message={error} onRetry={() => reload()} />;
  const shown = data ?? known;
  if (!shown || !client) return null;
  const s: SeriesDetail = shown;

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
  const awayId = (id: number) => offline && downloads.stateOf(id) !== 'done';
  const obi = next
    ? {
        label: placeIn(current) ? t('Continue {label}', { label: next.label }) : s.read === 0 ? t('Start reading {label}', { label: next.label }) : t('Read {label}', { label: next.label }),
        meta: placeIn(current) ?? (s.read === 0 ? tn('{n} chapters', s.chapters) : undefined),
      }
    : null;
  const savedHere = Object.values(downloads.index).filter((e) => e.seriesId === s.id);
  const savedBytes = savedHere.reduce((n, e) => n + e.bytes, 0);
  // the cover stands in only once it is known that there is no banner; till then its colour
  const bannerUri = s.banner ? client.imageUrl(s.banner) : waiting ? null : art.uri;

  const titleBlock = <SeriesTitleBlock s={s} wide={wide} waiting={waiting} />;

  const badges = <SeriesBadges s={s} />;

  const libraryRow = (
    <SeriesLibraryRow s={s} pending={shelf.pending === s.id} error={shelf.error} onToggle={() => void toggleLibrary()} onPickStatus={pickStatus} />
  );

  // SeriesHeader. The banner is shown whole: Back and the menu live in the bar above it, never on the art.
  // The cover reaches up into the banner; what stands beside it starts below the banner, so nothing sits on the artwork.
  const header = (
    <View testID="series-header" onLayout={(e) => (headerH.current = e.nativeEvent.layout.height)}>
      <View style={{ height: bannerH, backgroundColor: s.color ?? c.stock[stockFor(s.id)] }} className="overflow-hidden" testID={s.banner ? 'banner' : undefined}>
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
          quiet={awayId(next!.id)}
          icon={awayId(next!.id) ? 'download' : undefined}
          onPress={() => (awayId(next!.id) ? sayAway() : router.push(`/read/${next!.id}`))}
        />
      ) : s.chapters && s.chapter_list.length ? (
        <View className="mt-7" style={{ paddingHorizontal: pad }}>
          <Obi testID="read-again" quiet label={t('All read. Read again')} onPress={() => (awayId(s.chapter_list[0].id) ? sayAway() : router.push(`/read/${s.chapter_list[0].id}`))} />
        </View>
      ) : null}
    </View>
  );

  const tabs = (
    <SeriesTabs
      tab={tab}
      onTab={switchTab}
      pad={pad}
      busy={busy}
      sortable={s.chapters > 1}
      newestFirst={newestFirst}
      onSort={() => setNewestFirst(!newestFirst)}
      onJump={s.chapter_list.length >= LONG_LIST ? () => setJumping(true) : undefined}
    />
  );

  const items: Row[] =
    tab === 'about'
      ? [
          { kind: 'tabs', key: 'tabs' },
          { kind: 'about', key: 'about' },
        ]
      : waiting
        ? [{ kind: 'tabs', key: 'tabs' }, ...Array.from({ length: Math.min(8, s.chapters) }, (_, i): Row => ({ kind: 'waiting', key: `w-${i}` }))]
        : [{ kind: 'tabs', key: 'tabs' }, offline ? { kind: 'offline', key: 'offline' } : { kind: 'scraper', key: 'scraper' }, ...(rows.length ? rows : [{ kind: 'empty', key: 'empty' } as Row])];

  /** Brings a chapter into view. The rows between are not drawn yet, so the list gets there in a few steps. */
  const jumpTo = (chapterId: number) => {
    setJumping(false);
    const index = items.findIndex((r) => r.kind === 'chapter' && r.ch.id === chapterId);
    if (index < 0) return;
    setFound(chapterId);
    jumpTries.current = 0;
    listRef.current?.scrollToIndex({ index, viewPosition: 0.35, animated: false });
  };
  const onJumpFailed = (at: { index: number; averageItemLength: number }) => {
    if (jumpTries.current++ > 20) return;
    listRef.current?.scrollToOffset({ offset: headerH.current + at.averageItemLength * at.index, animated: false });
    setTimeout(() => listRef.current?.scrollToIndex({ index: at.index, viewPosition: 0.35, animated: false }), 80);
  };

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
          onScrollToIndexFailed={onJumpFailed}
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
            if (item.kind === 'offline')
              return (
                <View style={inner} className="pt-4">
                  <Text variant="muted" testID="series-offline">
                    {savedCount ? t('No connection. Only the chapters saved on this device can be read now.') : t('No connection, and no chapter of this series is saved on this device.')}
                  </Text>
                </View>
              );
            if (item.kind === 'waiting')
              return (
                <View style={inner} className="py-3">
                  <Skeleton className="h-9" />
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
            return <ChapterRow ch={item.ch} dl={dl} wide={wide} pad={pad} toneColor={c.tone} away={offline && dl !== 'done'} found={found === item.ch.id} onAway={sayAway} onMenu={onChapterMenu} />;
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
      {jumping ? <JumpSheet chapters={s.chapter_list} here={s.next} onClose={() => setJumping(false)} onJump={jumpTo} /> : null}
      {matching ? <MatchSheet seriesId={s.id} title={s.title} onClose={() => setMatching(false)} onChanged={() => void reload()} /> : null}
      {dialog}
    </View>
  );
}
