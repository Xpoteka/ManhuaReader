import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PixelRatio, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PagedReader } from '@/domains/reader/components/PagedReader';
import { ReaderHandle, VerticalReader } from '@/domains/reader/components/VerticalReader';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { SealMark } from '@/shared/ui/atoms/seal';
import { DotRow } from '@/shared/ui/atoms/tone';
import { Button } from '@/shared/ui/molecules/button';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import type { ChapterDetail } from '@/domains/reader/model/types';
import type { SeriesDetail } from '@/domains/series/model/types';
import { pageQuality, pagesAhead } from '@/shared/lib/connection';
import { useDownloadsActions } from '@/domains/reader/hooks/downloads';
import { isNightOwl } from '@/domains/reader/model/nightOwl';
import { chaptersToDrop, itemOf, Place, placeAfterDrop, segEndsOf, startPlace, StripItem, stripItems } from '@/domains/reader/model/layout';
import { offlineChapter } from '@/domains/reader/services/offline';
import { pageSource, type PageSource, pageVariant, withVariant } from '@/domains/reader/services/pageSource';
import { forgetOldPages, notePage } from '@/domains/reader/services/pictureCache';
import { useReportReaderBars } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { ProgressSaver } from '@/domains/reader/services/progress';
import { useSession } from '@/shared/session/session';
import { readerColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';

/** The reader is black in both themes: its chrome uses the reader tokens. */
function ChromeButton({
  icon,
  label,
  onPress,
  disabled,
  testID,
  text,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  text?: string;
}) {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      className={cn(
        'h-10 flex-row items-center justify-center gap-1.5 rounded-md',
        text ? 'px-3' : 'w-10',
        disabled ? 'opacity-40' : 'active:bg-white/10',
        Platform.select({ web: cn(!disabled && 'hover:bg-white/10') }),
      )}>
      <Icon name={icon} size={20} className="text-reader-foreground" />
      {text ? <Text className="font-strong text-[13px] leading-[18px] text-reader-foreground">{text}</Text> : null}
    </Pressable>
  );
}

/** Where this chapter stands in its series, for the end card. `finished`: chapters read to the end in this reader. */
function standing(series: SeriesDetail | null, chapterId: number, finished: ReadonlySet<number>) {
  if (!series) return null;
  const list = series.chapter_list;
  const at = list.findIndex((c) => c.id === chapterId);
  if (at < 0) return null;
  const done = (c: { id: number; progress: { completed: boolean } | null }, i: number) => i === at || finished.has(c.id) || !!c.progress?.completed;
  const read = list.filter(done).length;
  const from = Math.max(0, Math.min(at - 5, list.length - 10));
  const dots = list.slice(from, from + 10).map((c, i) => done(c, from + i));
  return { read, total: list.length, title: series.title, dots };
}

/**
 * The EndCard: after the last page. The chapter is stamped read, its place in the series as dots, then
 * "To be continued" and the next chapter, or "You're caught up".
 * The next chapter follows right after the card: scrolling or turning on simply goes on.
 */
function EndCard({
  chapter,
  series,
  finished,
  mode,
  onNext,
  onClose,
  bottom,
}: {
  chapter: ChapterDetail;
  series: SeriesDetail | null;
  finished: ReadonlySet<number>;
  mode: 'vertical' | 'paged';
  onNext: () => void;
  onClose: () => void;
  bottom: number;
}) {
  const st = standing(series, chapter.id, finished);
  const caughtUp = !chapter.next;
  // the clock when the card first came, so it doesn't change while it is read
  const [owl] = useState(() => isNightOwl(new Date()));
  return (
    <View testID="end-card" className="items-start gap-4 bg-reader px-6 pt-8" style={{ paddingBottom: 32 + bottom }}>
      <View className="w-full max-w-[420px] flex-row items-center gap-4">
        <SealMark size={56} className="border-reader" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-strong text-[15px] leading-5 text-reader-foreground">{t('{label}, read', { label: chapter.label })}</Text>
          {st ? (
            <Text variant="ui" className="text-reader-muted">
              {st.read === st.total ? t('All {total} chapters of {title}', { total: st.total, title: st.title }) : t('{read} of {total} chapters in {title}', { read: st.read, total: st.total, title: st.title })}
            </Text>
          ) : null}
          {st ? (
            <View className="mt-1 flex-row gap-1.5" accessibilityLabel={t('{read} of {total} read', { read: st.read, total: st.total })}>
              {st.dots.map((read, i) => (
                <View key={i} className={cn('h-2.5 w-2.5 rounded-full', read ? 'bg-seal' : 'border border-dashed border-reader-muted')} />
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <Text className="font-display text-[40px] leading-[48px] text-reader-foreground" role="heading">
        {caughtUp ? t('You’re caught up') : t('To be continued')}
      </Text>
      {owl ? (
        <Text variant="ui" className="-mt-2 text-reader-muted" testID="night-owl">
          {t('The sect elders are asleep. You should be too.')}
        </Text>
      ) : null}
      <View className="w-full max-w-[420px] gap-3">
        {caughtUp ? (
          <>
            <Button
              testID="find-new"
              size="lg"
              variant="outline"
              className="border-reader-foreground bg-transparent"
              onPress={() => router.navigate('/library')}>
              <Text className="text-reader-foreground">{t('Find something new')}</Text>
            </Button>
            <Button variant="link" className="self-start" onPress={onClose} testID="back-to-series">
              <Text className="text-reader-foreground">{t('Back to the series')}</Text>
            </Button>
          </>
        ) : (
          <>
            <Button testID="next-chapter" size="lg" variant="read" title={t('Next: {label}', { label: chapter.next!.label })} icon="play" onPress={onNext} />
            <Text variant="ui" className="text-reader-muted">
              {mode === 'vertical' ? t('Or keep scrolling, it follows right here') : t('Or keep turning, it follows right here')}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

export default function ReaderRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const asked = Number(id);
  // A chapter opened from outside (a link, Next chapter in the bar) is a fresh reader. A chapter the
  // reader scrolled or turned into by itself only changes the address, so reading goes on undisturbed.
  const [opened, setOpened] = useState({ root: asked, followed: [asked] });
  if (!opened.followed.includes(asked)) setOpened({ root: asked, followed: [asked] });
  const follow = useCallback((chapterId: number) => {
    setOpened((o) => (o.followed.includes(chapterId) ? o : { ...o, followed: [...o.followed, chapterId] }));
    router.setParams({ id: String(chapterId) });
  }, []);
  return <Reader key={opened.root} chapterId={opened.root} onFollow={follow} />;
}

/** A chapter open in the reader, and whether it comes from this device (downloaded) or the server. */
type Seg = { chapter: ChapterDetail; offline: boolean };

/** Quiet time after scrolling before chapters read long ago leave the strip (ms). */
const TRIM_AFTER_MS = 1_500;
/** Time the screen gets to let go of the pages before the reader is left (ms). */
const LET_GO_MS = 150;

/** The height of an end card in the vertical strip (it is drawn at this size, so the strip knows it in advance). */
const END_HEIGHT = 420;

function Reader({ chapterId, onFollow }: { chapterId: number; onFollow: (chapterId: number) => void }) {
  const { client, handleError } = useSession();
  const { prefs, modeFor, setSeriesMode, update } = usePrefs();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [segs, setSegs] = useState<Seg[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Where the reader opens (again after switching mode or direction): an item and how far into it. */
  const [start, setStart] = useState<{ index: number; offset: number } | null>(null);
  /** The chapter and page being read, for the header and the page number. */
  const [cur, setCur] = useState({ seg: 0, page: 0 });
  const [chrome, setChrome] = useState(true);
  // an audiobook playing meanwhile: its mini player shows with the bars, above the bottom one
  const [barHeight, setBarHeight] = useState(0);
  useReportReaderBars(chrome, barHeight);
  const [series, setSeries] = useState<SeriesDetail | null>(null);
  const [finished, setFinished] = useState<ReadonlySet<number>>(new Set());
  const [nextState, setNextState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const downloads = useDownloadsActions();
  const reader = useRef<ReaderHandle>(null);
  const saver = useMemo(() => (client ? new ProgressSaver(client) : null), [client]);
  const items = useMemo(() => stripItems(segs.map((s) => s.chapter)), [segs]);
  const segEnds = useMemo(() => segEndsOf(items, segs.length), [items, segs.length]);
  const place = useRef<Place | null>(null);
  const done = useRef(new Set<number>());

  // ---------------------------------------------------------------- load

  /** A chapter from this device when it was downloaded, else from the server. */
  const fetchChapter = useCallback(
    async (id: number): Promise<Seg> => {
      const local = await offlineChapter(id);
      if (local) return { chapter: local, offline: true };
      return { chapter: await client!.chapter(id), offline: false };
    },
    [client],
  );

  const load = useCallback(async () => {
    try {
      const seg = await fetchChapter(chapterId);
      const at = startPlace(seg.chapter.progress, seg.chapter.pages.length);
      setSegs([seg]);
      setCur({ seg: 0, page: at.page });
      setStart({ index: at.page, offset: at.offset });
      if (seg.offline) {
        // fresher neighbours from the server when it is reachable
        client
          ?.chapter(chapterId)
          .then((remote) =>
            setSegs((s) =>
              s.map((x, i) => (i === 0 ? { ...x, chapter: { ...x.chapter, progress: remote.progress, prev: remote.prev, next: remote.next } } : x)),
            ),
          )
          .catch(() => {});
      }
    } catch (e) {
      setError(handleError(e));
    }
  }, [chapterId, client, fetchChapter, handleError]);

  useEffect(() => {
    // load() only sets state after awaiting the chapter (from storage or the server)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Seamless reading: the next chapter joins the strip once the reader nears the end of the last one. */
  const loadingNext = useRef(false);
  const loadNext = useCallback(async () => {
    const last = segs[segs.length - 1]?.chapter;
    // after a failure the end card's Next button opens the chapter instead; no retrying on every scroll
    if (!last?.next || loadingNext.current || nextState === 'failed') return;
    loadingNext.current = true;
    setNextState('loading');
    try {
      const seg = await fetchChapter(last.next.id);
      setSegs((s) => (s[s.length - 1]?.chapter.id === last.id ? [...s, seg] : s));
      setNextState('idle');
    } catch {
      setNextState('failed');
    } finally {
      loadingNext.current = false;
    }
  }, [segs, nextState, fetchChapter]);

  // ---------------------------------------------------------------- progress

  /** A chapter read to its end: saved as finished, and the end card gets the series (where it stands). */
  const { markFinished } = downloads;
  const finish = useCallback(
    (seg: Seg) => {
      const ch = seg.chapter;
      if (done.current.has(ch.id)) return;
      done.current.add(ch.id);
      setFinished(new Set(done.current));
      saver?.record(ch.id, Math.max(0, ch.pages.length - 1), ch.pages.length, true, 1);
      markFinished(ch.id);
      if (!client) return;
      if (!series)
        client
          .series(ch.series_id)
          .then(setSeries)
          .catch(() => {});
    },
    [client, saver, series, markFinished],
  );

  // ---------------------------------------------------------------- long reads (1.28.0)

  /**
   * Chapters read long ago leave the top of the strip, and the strip is a new list again, at the same
   * place. On iPads the screen process keeps something for every page drawn in one long list and does
   * not let go while the list lives: an hour of reading reached its 3 GB limit and iOS restarted the
   * screen (2026-12-12/13, even with the app itself at 250 MB). Only in the vertical strip; the paged
   * reader has three pages at a time.
   */
  const trimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [generation, setGeneration] = useState(0);
  const trimRef = useRef<() => void>(() => {});
  useEffect(() => () => {
    if (trimTimer.current) clearTimeout(trimTimer.current);
  }, []);

  const onPlace = useCallback(
    (p: Place) => {
      place.current = p;
      const it = items[p.index];
      const reading = items[p.reading];
      if (!it || !reading) return;
      // the page being read, for the page number (the end card counts as the chapter's last page)
      const rSeg = segs[reading.seg];
      const rPage = reading.kind === 'page' ? reading.page : rSeg.chapter.pages.length - 1;
      setCur((c) => (c.seg === reading.seg && c.page === rPage ? c : { seg: reading.seg, page: rPage }));
      // saved: the page at the top of the screen and how far into it
      const seg = segs[it.seg];
      const n = seg.chapter.pages.length;
      if (it.kind === 'page') saver?.record(seg.chapter.id, it.page, n, undefined, p.offset);
      else saver?.record(seg.chapter.id, n - 1, n, undefined, 1);
      // every chapter whose last page was seen to its end is finished (O(1) lookup via precomputed segEnds)
      for (let i = 0; i < segs.length; i++) {
        const end = segEnds[i];
        if (end > 0 && p.seen >= end - 1) finish(segs[i]);
      }
      // close to the end of the last chapter: fetch the next one
      const lastEnd = segEnds[segs.length - 1] ?? -1;
      if (lastEnd >= 0 && lastEnd - p.reading <= 3) void loadNext();
      // far into a long read: the strip starts again once the reader stops scrolling for a moment
      if (chaptersToDrop(reading.seg) > 0) {
        if (trimTimer.current) clearTimeout(trimTimer.current);
        trimTimer.current = setTimeout(() => trimRef.current(), TRIM_AFTER_MS);
      }
    },
    [items, segs, segEnds, saver, finish, loadNext],
  );


  // the chapter being read is in the address, so reloading the page opens it
  const curId = segs[cur.seg]?.chapter.id;
  useEffect(() => {
    if (curId !== undefined && (curId !== chapterId || segs.length > 1)) onFollow(curId);
  }, [curId, chapterId, segs.length, onFollow]);

  useEffect(() => {
    if (!saver) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') void saver.flush();
    });
    const onHide = () => void saver.flush();
    if (Platform.OS === 'web') globalThis.addEventListener?.('pagehide', onHide);
    return () => {
      sub.remove();
      if (Platform.OS === 'web') globalThis.removeEventListener?.('pagehide', onHide);
      void saver.flush().finally(() => saver.dispose());
    };
  }, [saver]);

  // ---------------------------------------------------------------- screen on, memory, prefetch

  // iOS says memory is short: let go of every picture held only for speed (1.27.0, the iPad restarts)
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('memoryWarning', () => void Image.clearMemoryCache().catch(() => false));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!prefs.keepAwake || Platform.OS === 'web') return;
    void activateKeepAwakeAsync('reader').catch(() => {});
    return () => void deactivateKeepAwake('reader').catch(() => {});
  }, [prefs.keepAwake]);

  // which copy of each page (1.25.0, pageSource.ts): chosen once, so a change of connection doesn't load a shown page again
  const variants = useRef(new Map<string, string>());
  const prefetched = useRef(new Set<string>());
  const pageNotes = useRef(new Map<string, { chapterId: number; key: string }>());
  const shownPoints = prefs.maxWidth ? Math.min(width, prefs.maxWidth) : width;
  useEffect(() => {
    prefetched.current.clear();
  }, [client, shownPoints]);
  const pageUrl = useCallback(
    (it: StripItem & { kind: 'page' }) => {
      let v = variants.current.get(it.key);
      if (v === undefined) {
        v = pageVariant(it.data.width, shownPoints, PixelRatio.get(), pageQuality());
        variants.current.set(it.key, v);
      }
      return withVariant(it.data.url, v);
    },
    [shownPoints],
  );
  // One picture object per page, kept: the picture views load a page again whenever they get a new
  // object, even an equal one (PageImage.tsx, the 1.27.0 iPad restarts).
  const sources = useRef<{ client: unknown; pageUrl: unknown; map: Map<string, PageSource> }>({ client: null, pageUrl: null, map: new Map() });
  const source = useCallback(
    (it: StripItem & { kind: 'page' }): PageSource => {
      const kept = sources.current;
      if (kept.client !== client || kept.pageUrl !== pageUrl) sources.current = { client, pageUrl, map: new Map() };
      const map = sources.current.map;
      const seg = segs[it.seg];
      const id = `${seg?.chapter.id}:${seg?.offline ? 'here' : 'server'}:${it.key}`;
      let src = map.get(id);
      if (src) return src;
      if (!seg || seg.offline) src = { uri: it.data.url };
      else {
        src = pageSource(client!, pageUrl(it));
        pageNotes.current.set(it.key, { chapterId: seg.chapter.id, key: src.cacheKey ?? src.uri });
      }
      map.set(id, src);
      return src;
    },
    [segs, client, pageUrl],
  );
  // Stable callback so PageImage memoization never breaks when new chapters join the strip.
  const onPageLoaded = useCallback((itemKey: string) => {
    const entry = pageNotes.current.get(itemKey);
    if (entry) notePage(entry.chapterId, entry.key);
  }, []);

  // pages of older chapters read online leave the phone when advancing during binge reading and when the reader closes
  useEffect(() => {
    if (cur.seg >= 2 || generation > 0) void forgetOldPages().catch(() => 0);
  }, [cur.seg, generation]);
  useEffect(() => () => void forgetOldPages().catch(() => 0), []);

  const readingItem = segs.length ? itemOf(items, cur.seg, cur.page) : 0;
  useEffect(() => {
    if (!client) return;
    // fewer pages ahead on mobile data and slow connections (connection.ts); deduplicated so each URL prefetches once
    const ahead: PageSource[] = [];
    for (const it of items.slice(readingItem + 1, readingItem + 1 + pagesAhead())) {
      if (it.kind !== 'page' || segs[it.seg]?.offline) continue;
      const src = source(it);
      if (prefetched.current.has(src.uri)) continue;
      prefetched.current.add(src.uri);
      notePage(segs[it.seg].chapter.id, src.cacheKey ?? src.uri);
      ahead.push(src);
    }
    if (!ahead.length) return;
    if (Platform.OS === 'web') void Image.prefetch(ahead.map((a) => a.uri), 'disk').catch(() => {});
    // "Purpose: prefetch": the server makes the pages being looked at first (1.25.0)
    else void Image.prefetch(ahead.map((a) => a.uri), { cachePolicy: 'disk', headers: { ...ahead[0].headers, Purpose: 'prefetch' } }).catch(() => {});
  }, [items, readingItem, segs, client, source]);

  // ---------------------------------------------------------------- navigation

  /**
   * Leaving: the pages go off the screen first, and only then the reader (1.28.0). On iPads the screen
   * process frees the pages and draws the screen behind at the same moment otherwise, and after a long
   * read that moment took it past its limit (the restart came as the chapter was left).
   */
  const [leaving, setLeaving] = useState(false);
  const letGo = useCallback(async () => {
    setLeaving(true);
    if (Platform.OS !== 'web') await new Promise((r) => setTimeout(r, LET_GO_MS));
  }, []);

  const openChapter = useCallback(
    async (target: number) => {
      await saver?.flush();
      await letGo();
      router.replace(`/read/${target}`);
    },
    [saver, letGo],
  );

  const close = useCallback(async () => {
    await saver?.flush();
    await letGo();
    const ch = segs[cur.seg]?.chapter ?? segs[0]?.chapter;
    if (router.canGoBack()) router.back();
    else if (ch) router.replace(`/series/${ch.series_id}`);
    else router.replace('/');
  }, [saver, segs, cur.seg, letGo]);

  /** Next on an end card: jump to the next chapter's first page when it is already here. */
  const goNext = useCallback(
    (seg: number) => {
      const next = segs[seg]?.chapter.next;
      if (!next) return;
      if (segs[seg + 1]?.chapter.id === next.id) reader.current?.toItem(itemOf(items, seg + 1, 0));
      else void openChapter(next.id);
    },
    [segs, items, openChapter],
  );

  const toggleChrome = useCallback(() => setChrome((v) => !v), []);
  const hideChrome = useCallback(() => setChrome(false), []);
  const onEdge = useCallback(() => setChrome(true), []);

  const chapter = segs[cur.seg]?.chapter ?? null;
  const mode = chapter ? modeFor(chapter.series_id) : prefs.mode;
  useEffect(() => {
    trimRef.current = () => {
      const at = place.current;
      if (mode !== 'vertical' || leaving || !at) return;
      const drop = chaptersToDrop(items[at.reading]?.seg ?? 0);
      if (!drop) return;
      place.current = null;
      setSegs((s) => s.slice(drop));
      setCur((c) => ({ seg: Math.max(0, c.seg - drop), page: c.page }));
      setStart(placeAfterDrop(items, drop, at));
      setGeneration((g) => g + 1);
    };
  }, [mode, leaving, items]);

  /** Switching mode or direction opens the other reader at the same place. */
  const reopenHere = useCallback(() => {
    const p = place.current;
    if (p) setStart({ index: p.index, offset: p.offset });
  }, []);

  // keyboard on the web and with hardware keyboards on tablets
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      const rtl = prefs.direction === 'rtl';
      if (e.key === 'Escape') void close();
      else if (e.key === 'm') setChrome((v) => !v);
      else if (mode === 'paged') {
        if (e.key === 'ArrowRight') reader.current?.go(rtl ? 'prev' : 'next');
        else if (e.key === 'ArrowLeft') reader.current?.go(rtl ? 'next' : 'prev');
        else return;
        e.preventDefault();
      } else if (e.key === 'ArrowRight' && chapter?.next) void openChapter(chapter.next.id);
      else if (e.key === 'ArrowLeft' && chapter?.prev) void openChapter(chapter.prev.id);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [prefs.direction, mode, chapter, close, openChapter]);

  const renderEnd = useCallback(
    (it: StripItem & { kind: 'end' }) => {
      const seg = segs[it.seg];
      const last = !seg.chapter.next;
      return (
        <View style={mode === 'vertical' ? { flex: 1 } : undefined}>
          <EndCard
            chapter={seg.chapter}
            series={series}
            finished={finished}
            mode={mode}
            bottom={last && mode === 'vertical' ? insets.bottom : 0}
            onNext={() => goNext(it.seg)}
            onClose={() => void close()}
          />
          {!last && it.seg === segs.length - 1 && nextState === 'failed' ? (
            <Text variant="ui" className="px-6 text-reader-muted" testID="next-failed">{t('The next chapter did not load here. Next opens it on its own.')}</Text>
          ) : null}
        </View>
      );
    },
    [segs, series, finished, mode, insets.bottom, goNext, close, nextState],
  );
  const endHeight = useCallback((it: StripItem & { kind: 'end' }) => END_HEIGHT + (segs[it.seg]?.chapter.next ? 0 : insets.bottom), [segs, insets.bottom]);

  // ---------------------------------------------------------------- render

  if (error) {
    return (
      <View className="flex-1 bg-background">
        <ErrorView
          title={t('The chapter did not open')}
          message={error}
          onRetry={() => {
            setError(null);
            void load();
          }}>
          <Button title={t('Back')} variant="outline" onPress={() => void close()} />
        </ErrorView>
      </View>
    );
  }
  if (!chapter || !start) return <Loading label={t('Opening chapter')} />;

  const n = chapter.pages.length;
  const page = Math.min(cur.page, Math.max(0, n - 1));
  const wideBar = width >= 640;

  return (
    <View style={{ flex: 1, backgroundColor: readerColors.bg }} testID="reader">
      <StatusBar hidden={!chrome} style="light" />
      {leaving ? null : segs[0].chapter.pages.length === 0 ? (
        <ErrorView message={t('This chapter has no pages.')} />
      ) : mode === 'vertical' ? (
        <VerticalReader
          key={`v-${generation}-${start.index}-${start.offset}`}
          ref={reader}
          items={items}
          source={source}
          width={width}
          height={height}
          maxWidth={prefs.maxWidth}
          gap={prefs.gap}
          start={start}
          endHeight={endHeight}
          renderEnd={renderEnd}
          onPlace={onPlace}
          onTap={toggleChrome}
          onScrollStart={hideChrome}
          onPageLoaded={onPageLoaded}
        />
      ) : (
        <PagedReader
          key={`p-${prefs.direction}-${start.index}-${start.offset}`}
          ref={reader}
          items={items}
          source={source}
          width={width}
          height={height}
          maxWidth={prefs.maxWidth}
          rtl={prefs.direction === 'rtl'}
          start={start}
          tapToTurn={prefs.tapToTurn}
          renderEnd={renderEnd}
          onPlace={onPlace}
          onTap={toggleChrome}
          onEdge={onEdge}
          onScrollStart={hideChrome}
          onPageLoaded={onPageLoaded}
        />
      )}

      {!chrome ? (
        <View
          pointerEvents="none"
          className="absolute rounded-full bg-black/60 px-2.5 py-0.5"
          style={{ bottom: 8 + insets.bottom, [prefs.direction === 'rtl' && mode === 'paged' ? 'left' : 'right']: 12 }}>
          <Text variant="nombre" className="text-reader-foreground" testID="page-indicator-small">
            {page + 1} / {n}
          </Text>
        </View>
      ) : (
        <>
          <View
            className="absolute left-0 right-0 top-0 flex-row items-center gap-2 border-b-hairline border-white/10 bg-reader-chrome px-2 pb-2"
            style={{ paddingTop: insets.top + 8 }}>
            <ChromeButton icon="back" label={t('Close the reader')} onPress={() => void close()} testID="reader-close" />
            <Pressable className="min-w-0 flex-1" onPress={() => void close()}>
              <Text numberOfLines={1} className="font-strong text-[15px] leading-5 text-reader-foreground">
                {chapter.series_title}
              </Text>
              <Text numberOfLines={1} variant="caption" className="text-reader-muted">
                {chapter.title && chapter.title !== chapter.label ? `${chapter.label}, ${chapter.title}` : chapter.label}
                {segs[cur.seg]?.offline ? t(', on this device') : ''}
              </Text>
            </Pressable>
          </View>
          <View
            onLayout={(e) => setBarHeight(Math.round(e.nativeEvent.layout.height))}
            className="absolute bottom-0 left-0 right-0 flex-row items-center gap-1 border-t-hairline border-white/10 bg-reader-chrome px-2 pt-2"
            style={{ paddingBottom: insets.bottom + 8 }}>
            <ChromeButton
              icon="skip-back"
              label={t('Previous chapter')}
              disabled={!chapter.prev}
              onPress={() => chapter.prev && void openChapter(chapter.prev.id)}
              testID="prev-chapter"
            />
            <View className="min-w-0 flex-1 gap-1.5 px-2">
              <Text variant="caption-strong" className="text-center text-reader-foreground" testID="page-indicator">
                {page + 1} / {n}
              </Text>
              <View className="relative h-1 w-full" role="progressbar" aria-valuenow={Math.round(((page + 1) / n) * 100)}>
                <DotRow color={readerColors.muted} cell={4} radius={0.7} />
                <View className="h-full rounded-full bg-seal" style={{ width: `${n ? ((page + 1) / n) * 100 : 0}%` }} />
              </View>
            </View>
            <ChromeButton
              icon="skip-forward"
              label={t('Next chapter')}
              disabled={!chapter.next}
              onPress={() => chapter.next && void openChapter(chapter.next.id)}
              testID="next-chapter-bar"
            />
            <View className="mx-1 h-6 w-px bg-white/15" />
            <ChromeButton
              testID="toggle-mode"
              icon={mode === 'vertical' ? 'rows' : 'pages'}
              label={mode === 'vertical' ? t('Vertical, switch to paged') : t('Paged, switch to vertical')}
              text={wideBar ? (mode === 'vertical' ? t('Vertical') : t('Paged')) : undefined}
              onPress={() => {
                reopenHere();
                setSeriesMode(chapter.series_id, mode === 'vertical' ? 'paged' : 'vertical');
              }}
            />
            {mode === 'paged' ? (
              <ChromeButton
                testID="toggle-direction"
                icon="swap"
                label={prefs.direction === 'ltr' ? t('Left to right, change direction') : t('Right to left, change direction')}
                text={wideBar ? (prefs.direction === 'ltr' ? t('Left to right') : t('Right to left')) : undefined}
                onPress={() => {
                  reopenHere();
                  update({ direction: prefs.direction === 'ltr' ? 'rtl' : 'ltr' });
                }}
              />
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}
