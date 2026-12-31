import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { type ErrorBoundaryProps, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EndCard } from '@/domains/reader/components/EndCard';
import { PagedReader } from '@/domains/reader/components/PagedReader';
import { ReaderChrome } from '@/domains/reader/components/ReaderChrome';
import { ReaderHandle, VerticalReader } from '@/domains/reader/components/VerticalReader';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Button } from '@/shared/ui/molecules/button';
import { Text } from '@/shared/ui/atoms/text';
import type { ChapterDetail, Progress } from '@/domains/reader/model/types';
import type { SeriesDetail } from '@/domains/series/model/types';
import { useDownloadsActions } from '@/domains/reader/hooks/downloads';
import { createReadingPlace } from '@/domains/reader/hooks/readingPlace';
import { usePageSources } from '@/domains/reader/hooks/usePageSources';
import { useReaderKeys } from '@/domains/reader/hooks/useReaderKeys';
import { IdleWakeController } from '@/domains/reader/model/idleWake';
import {
  chaptersToDrop,
  fromPageProgress,
  itemOf,
  Place,
  placeAfterDrop,
  segEndsOf,
  startPlace,
  StripItem,
  stripItems,
  toPageProgress,
} from '@/domains/reader/model/layout';
import {
  coldSliceRefreshMs,
  hasUnslicedTallPages,
  mergeRemoteChapter,
  parsePageItemKey,
} from '@/domains/reader/model/mergePages';
import { openingPlace } from '@/domains/reader/model/place';
import { offlineChapter } from '@/domains/reader/services/offline';
import { forgetOldPages } from '@/domains/reader/services/pictureCache';
import { progressSaver } from '@/domains/reader/services/progress';
import { refreshWarmedChapter, warmedChapter } from '@/domains/reader/services/warmChapter';
import { useReportReaderBars } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { subscribeReachability } from '@/shared/lib/connection';
import { withTimeout } from '@/shared/lib/async';
import { useSession } from '@/shared/session/session';
import { readerColors } from '@/shared/lib/theme';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** Something in the reader broke while drawing: try again, or back to where the reader came from. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View className="flex-1 bg-background" testID="reader-error">
      <ErrorView title={t('The chapter did not open')} message={error.message} onRetry={() => void retry()}>
        <Button
          title={t('Back to the series')}
          variant="outline"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </ErrorView>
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

/**
 * A chapter open in the reader, and whether it comes from this device (downloaded / ring buffer) or the server.
 * `ready`: fetched before it was opened (warmChapter.ts), so its place may have moved since.
 */
type Seg = { chapter: ChapterDetail; offline: boolean; ready?: boolean };

/** Quiet time after scrolling before chapters read long ago leave the strip (ms). */
const TRIM_AFTER_MS = 1_500;
/** Time the screen gets to let go of the pages before the reader is left (ms). */
const LET_GO_MS = 150;

/** The height of an end card in the vertical strip (it is drawn at this size, so the strip knows it in advance). */
const END_HEIGHT = 420;
/** A chapter on this device waits this long at most for the server to say where it was left elsewhere (ms). */
const PLACE_WAIT_MS = 500;
/** A chapter fetched ahead waits less: what it was fetched with is minutes old at most (ms). */
const READY_WAIT_MS = 150;
const EMPTY_LOADED_PAGES: ReadonlySet<number> = new Set();

function Reader({ chapterId, onFollow }: { chapterId: number; onFollow: (chapterId: number) => void }) {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const { prefs, setupFor, setSeriesMode, setSeriesDirection } = usePrefs();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [segs, setSegs] = useState<Seg[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Where the reader opens (again after switching mode or direction): an item and how far into it. */
  const [start, setStart] = useState<{ index: number; offset: number } | null>(null);
  /** The chapter being read. Its page changes on every turn and lives outside React state, for the chrome only (ReaderChrome). */
  const [curSeg, setCurSeg] = useState(0);
  const [readingPlace] = useState(createReadingPlace);
  const [chrome, setChrome] = useState(true);
  // an audiobook playing meanwhile: its mini player shows with the bars, above the bottom one
  const [barHeight, setBarHeight] = useState(0);
  useReportReaderBars(chrome, barHeight);
  const [series, setSeries] = useState<SeriesDetail | null>(null);
  const [finished, setFinished] = useState<ReadonlySet<number>>(new Set());
  const [nextState, setNextState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const downloads = useDownloadsActions();
  const reader = useRef<ReaderHandle>(null);
  const saver = useMemo(() => (client ? progressSaver(client) : null), [client]);

  const chapter = segs[curSeg]?.chapter ?? null;
  const { mode, direction } = chapter ? setupFor(chapter.series_id, chapter.series_type) : { mode: 'vertical' as const, direction: 'ltr' as const };
  const items = useMemo(() => stripItems(segs.map((s) => s.chapter), { expandSlices: mode === 'vertical' }), [segs, mode]);
  const segEnds = useMemo(() => segEndsOf(items, segs.length), [items, segs.length]);
  const place = useRef<Place | null>(null);
  const done = useRef(new Set<number>());

  // Activity-reset screen wake lock (4-minute inactivity release, docs/resilient-reading-paper.md §3.5)
  const wakeRef = useRef<IdleWakeController | null>(null);
  useEffect(() => {
    if (!prefs.keepAwake || Platform.OS === 'web') return;
    const ctrl = new IdleWakeController(
      () => void activateKeepAwakeAsync('reader').catch(() => {}),
      () => void deactivateKeepAwake('reader').catch(() => {}),
    );
    wakeRef.current = ctrl;
    ctrl.touch();
    return () => {
      wakeRef.current = null;
      ctrl.dispose();
    };
  }, [prefs.keepAwake]);

  // ---------------------------------------------------------------- load

  /** A chapter from this device (saved offline or Commute Ring Buffer), else from the server. */
  const fetchChapter = useCallback(
    async (id: number): Promise<Seg> => {
      const local = await offlineChapter(id);
      if (local) return { chapter: local, offline: true };
      const ready = warmedChapter(client, id);
      if (ready) return { chapter: ready, offline: false, ready: true };
      return { chapter: await client!.chapter(id), offline: false };
    },
    [client],
  );

  // read when a chapter opens, not followed: a setting changed while reading must not open the chapter again
  const setupRef = useRef(setupFor);
  useEffect(() => {
    setupRef.current = setupFor;
  }, [setupFor]);
  const isOpen = useRef(false);
  /** Opened from this device before the server said where it was left elsewhere: where that was, until the reader moves. */
  const unsure = useRef<{ page: number; offset: number } | null>(null);
  const refresh = useRef<{ mounted: boolean; epoch: number; timer: ReturnType<typeof setTimeout> | null }>({
    mounted: true,
    epoch: 0,
    timer: null,
  });
  /** Loaded page indices per chapterId (whole-page or slice loads), so removed slices stay stable on loaded pages. */
  const loadedPagesByChapter = useRef(new Map<number, Set<number>>());

  useEffect(() => {
    const r = refresh.current;
    r.mounted = true;
    return () => {
      r.mounted = false;
      r.epoch++;
      if (r.timer) {
        clearTimeout(r.timer);
        r.timer = null;
      }
    };
  }, [chapterId]);

  useEffect(() => {
    const open = new Set(segs.map((s) => s.chapter.id));
    for (const id of [...loadedPagesByChapter.current.keys()]) {
      if (!open.has(id)) loadedPagesByChapter.current.delete(id);
    }
  }, [segs]);

  const load = useCallback(async () => {
    // a new client (a renewed sign-in) while reading: the chapter stays open where it is
    if (isOpen.current) return;
    const r = refresh.current;
    const epoch = ++r.epoch;
    try {
      // read before the server is asked, so a place on its way there is not taken for an old one
      const kept = saver ? await saver.place(chapterId) : null;
      const seg = await fetchChapter(chapterId);
      const fromHere = seg.offline || !!seg.ready;
      let server: Progress | null | undefined = fromHere ? undefined : seg.chapter.progress;
      if (fromHere && client && (!kept || kept.sent)) {
        server = await withTimeout(client.progress(chapterId), seg.offline ? PLACE_WAIT_MS : READY_WAIT_MS).then(
          (res) => res.progress,
          () => undefined,
        );
      }
      if (!r.mounted || r.epoch !== epoch || isOpen.current) return;
      if (server !== undefined) saver?.adopt(chapterId, server);
      const at = startPlace(openingPlace(kept, server, fromHere ? seg.chapter.progress : null), seg.chapter.pages.length);
      isOpen.current = true;
      unsure.current = fromHere && server === undefined && (!kept || kept.sent) ? at : null;
      const initialMode = setupRef.current(seg.chapter.series_id, seg.chapter.series_type).mode;
      const initialItems = stripItems([seg.chapter], { expandSlices: initialMode === 'vertical' });
      const mapped = fromPageProgress(initialItems, 0, at.page, at.offset);
      setSegs([seg]);
      setCurSeg(0);
      readingPlace.set({ seg: 0, page: at.page });
      setStart(mapped);
      if (fromHere) {
        // fresher neighbours (and newly analyzed slices/thumbhashes) from the server when it is reachable
        client
          ?.chapter(chapterId)
          .then((remote) => {
            if (!r.mounted || r.epoch !== epoch) return;
            if (!seg.offline && client) refreshWarmedChapter(client, remote);
            const cur = readingPlace.get();
            const afterPage = cur.seg === 0 ? cur.page : Number.POSITIVE_INFINITY;
            const loadedPages = loadedPagesByChapter.current.get(chapterId) ?? EMPTY_LOADED_PAGES;
            const merged = mergeRemoteChapter(seg.chapter, remote, { offline: seg.offline, afterPage, loadedPages });
            // the server answered late: go to its place, unless reading has begun
            if (unsure.current) {
              unsure.current = null;
              saver?.adopt(chapterId, remote.progress);
              const later = startPlace(remote.progress, merged.pages.length);
              if (remote.progress && (later.page !== at.page || later.offset !== at.offset)) {
                const now = stripItems([merged], { expandSlices: setupRef.current(merged.series_id, merged.series_type).mode === 'vertical' });
                readingPlace.set({ seg: 0, page: later.page });
                setStart(fromPageProgress(now, 0, later.page, later.offset));
              }
            }
            setSegs((s) =>
              s[0]?.chapter.id !== chapterId
                ? s
                : [{ ...s[0], chapter: mergeRemoteChapter(s[0].chapter, remote, { offline: s[0].offline, afterPage, loadedPages }) }, ...s.slice(1)],
            );
          })
          .catch(() => {
            if (!r.mounted || r.epoch !== epoch) return;
            unsure.current = null;
          });
      } else if (!seg.offline && client && hasUnslicedTallPages(seg.chapter)) {
        // Cold-opened chapter: the server analyzed up to 2 tall pages from the opening page synchronously and
        // queued the rest in the background; do a single delayed refresh (sooner when the opening page itself
        // still lacks slices) so unloaded/upcoming pages adopt slices instead of monoliths.
        if (r.timer) clearTimeout(r.timer);
        r.timer = setTimeout(() => {
          r.timer = null;
          if (!r.mounted || r.epoch !== epoch) return;
          client
            .chapter(chapterId)
            .then((remote) => {
              if (!r.mounted || r.epoch !== epoch) return;
              refreshWarmedChapter(client, remote);
              const cur = readingPlace.get();
              const afterPage = cur.seg === 0 ? cur.page : Number.POSITIVE_INFINITY;
              const loadedPages = loadedPagesByChapter.current.get(chapterId) ?? EMPTY_LOADED_PAGES;
              setSegs((s) =>
                s[0]?.chapter.id !== chapterId
                  ? s
                  : [{ ...s[0], chapter: mergeRemoteChapter(s[0].chapter, remote, { offline: s[0].offline, afterPage, loadedPages }) }, ...s.slice(1)],
              );
            })
            .catch(() => {});
        }, coldSliceRefreshMs(seg.chapter, at.page));
      }
    } catch (e) {
      if (r.mounted && r.epoch === epoch) setError(handleError(e));
    }
  }, [chapterId, client, saver, fetchChapter, handleError, readingPlace]);

  useEffect(() => {
    // load() only sets state after awaiting the chapter (from storage or the server)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Seamless reading: the next chapter joins the strip at 50% progress (or 3 items from end), auto-retrying on reconnect. */
  const loadingNext = useRef(false);
  const loadNext = useCallback(
    async (force = false) => {
      const last = segs[segs.length - 1]?.chapter;
      if (!last?.next || loadingNext.current || (!force && nextState === 'failed')) return;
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
    },
    [segs, nextState, fetchChapter],
  );

  // Reachability recovery: when connectivity returns after a dead zone, retry next chapter automatically
  useEffect(() => {
    return subscribeReachability((online) => {
      if (online && nextState === 'failed') void loadNext(true);
    });
  }, [nextState, loadNext]);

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

  const trimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [generation, setGeneration] = useState(0);
  const trimRef = useRef<() => void>(() => {});
  useEffect(
    () => () => {
      if (trimTimer.current) clearTimeout(trimTimer.current);
    },
    [],
  );

  /** Tells the loading ahead which picture is being read (usePageSources, below). */
  const readingRef = useRef<(index: number) => void>(() => {});
  const onPlace = useCallback(
    (p: Place) => {
      wakeRef.current?.touch();
      place.current = p;
      readingRef.current(p.reading);
      const it = items[p.index];
      const reading = items[p.reading];
      if (!it || !reading) return;
      // the logical page being read, for the page indicator (the end card counts as the chapter's last page)
      const rSeg = segs[reading.seg];
      const rPage = reading.kind === 'end' ? rSeg.chapter.pages.length - 1 : reading.page;
      setCurSeg(reading.seg);
      readingPlace.set({ seg: reading.seg, page: rPage });
      // Map slice/gutter local offset back to source (page, offset) for backward-compatible cross-device sync
      const seg = segs[it.seg];
      const n = seg.chapter.pages.length;
      const mapped = toPageProgress(it, p.offset, n);
      const opened = unsure.current;
      // not moved yet: the server may still know a later place, which this one must not replace
      const still = opened && it.seg === 0 && mapped.page === opened.page && Math.abs(mapped.offset - opened.offset) < 0.01;
      if (!still) {
        unsure.current = null;
        saver?.record(seg.chapter.id, mapped.page, n, undefined, mapped.offset);
      }
      // every chapter whose last item was seen to its end is finished (O(1) lookup via precomputed segEnds)
      for (let i = 0; i < segs.length; i++) {
        const end = segEnds[i];
        if (end > 0 && p.seen >= end - 1) finish(segs[i]);
      }
      // Early cross-chapter prefetch: trigger at 50% through the last loaded chapter (or within 3 items of its end)
      const lastSegIdx = segs.length - 1;
      const lastEnd = segEnds[lastSegIdx] ?? -1;
      const lastStart = lastSegIdx > 0 ? (segEnds[lastSegIdx - 1] ?? -1) + 1 : 0;
      const lastLen = Math.max(1, lastEnd - lastStart);
      if (lastEnd >= 0 && (lastEnd - p.reading <= 3 || p.reading - lastStart >= Math.floor(lastLen / 2))) {
        void loadNext();
      }
      // far into a long read: the strip starts again once the reader stops scrolling for a moment
      if (chaptersToDrop(reading.seg) > 0) {
        if (trimTimer.current) clearTimeout(trimTimer.current);
        trimTimer.current = setTimeout(() => trimRef.current(), TRIM_AFTER_MS);
      }
    },
    [items, segs, segEnds, saver, finish, loadNext, readingPlace],
  );

  // the chapter being read is in the address, so reloading the page opens it
  const curId = segs[curSeg]?.chapter.id;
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
      void saver.flush();
    };
  }, [saver]);

  // ---------------------------------------------------------------- memory, prefetch

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('memoryWarning', () => void Image.clearMemoryCache().catch(() => false));
    return () => sub.remove();
  }, []);

  const shownPoints = prefs.maxWidth ? Math.min(width, prefs.maxWidth) : width;
  const onBurst = useCallback(() => saver?.flushIfPending(), [saver]);
  const { source, sliceSource, onPageLoaded, recordScrollY, onReading } = usePageSources({
    client,
    segs,
    items,
    shownPoints,
    viewportHeight: height,
    place: readingPlace,
    onBurst,
  });
  const handlePageLoaded = useCallback(
    (itemKey: string) => {
      const parsed = parsePageItemKey(itemKey);
      if (parsed) {
        let set = loadedPagesByChapter.current.get(parsed.chapterId);
        if (!set) {
          set = new Set();
          loadedPagesByChapter.current.set(parsed.chapterId, set);
        }
        set.add(parsed.page);
      }
      onPageLoaded(itemKey);
    },
    [onPageLoaded],
  );
  useEffect(() => {
    readingRef.current = onReading;
  }, [onReading]);

  // pages of older chapters read online leave the phone when advancing during binge reading and when the reader closes
  useEffect(() => {
    if (curSeg >= 2 || generation > 0) void forgetOldPages().catch(() => 0);
  }, [curSeg, generation]);
  useEffect(() => () => void forgetOldPages().catch(() => 0), []);

  // ---------------------------------------------------------------- navigation

  const [leaving, setLeaving] = useState(false);
  const letGo = useCallback(async () => {
    setLeaving(true);
    if (Platform.OS !== 'web') await new Promise((r) => setTimeout(r, LET_GO_MS));
  }, []);

  const openChapter = useCallback(
    async (target: number) => {
      void saver?.flush();
      await letGo();
      router.replace(`/read/${target}`);
    },
    [saver, letGo],
  );

  const close = useCallback(async () => {
    // not waited for: the screens below already have the place (usePlaces.tsx), and load again once it is answered
    void saver?.flush();
    await letGo();
    const ch = segs[curSeg]?.chapter ?? segs[0]?.chapter;
    if (router.canGoBack()) router.back();
    else if (ch) router.replace(`/series/${ch.series_id}`);
    else router.replace('/');
  }, [saver, segs, curSeg, letGo]);

  const goNext = useCallback(
    (seg: number) => {
      const next = segs[seg]?.chapter.next;
      if (!next) return;
      if (segs[seg + 1]?.chapter.id === next.id) reader.current?.toItem(itemOf(items, seg + 1, 0));
      else void openChapter(next.id);
    },
    [segs, items, openChapter],
  );

  const seek = useCallback(
    (seg: number, page: number) => {
      wakeRef.current?.touch();
      reader.current?.toItem(itemOf(items, seg, page), true);
    },
    [items],
  );

  const toggleChrome = useCallback(() => {
    wakeRef.current?.touch();
    setChrome((v) => !v);
  }, []);
  const hideChrome = useCallback(() => {
    wakeRef.current?.touch();
    setChrome(false);
  }, []);
  const onEdge = useCallback(() => {
    wakeRef.current?.touch();
    setChrome(true);
  }, []);

  useEffect(() => {
    trimRef.current = () => {
      const at = place.current;
      if (mode !== 'vertical' || leaving || !at) return;
      const drop = chaptersToDrop(items[at.reading]?.seg ?? 0);
      if (!drop) return;
      place.current = null;
      setSegs((s) => s.slice(drop));
      setCurSeg((c) => Math.max(0, c - drop));
      const was = readingPlace.get();
      readingPlace.set({ seg: Math.max(0, was.seg - drop), page: was.page });
      setStart(placeAfterDrop(items, drop, at));
      setGeneration((g) => g + 1);
    };
  }, [mode, leaving, items, readingPlace]);

  /** Switching mode or direction opens the other reader at the exact same source (page, offset). */
  const reopenForMode = useCallback(
    (targetMode: 'vertical' | 'paged') => {
      const p = place.current;
      if (!p) return;
      const it = items[p.index];
      if (!it) return;
      const seg = segs[it.seg];
      const mapped = toPageProgress(it, p.offset, seg?.chapter.pages.length ?? 1);
      const nextItems = stripItems(segs.map((s) => s.chapter), { expandSlices: targetMode === 'vertical' });
      setStart(fromPageProgress(nextItems, it.seg, mapped.page, mapped.offset));
    },
    [items, segs],
  );

  const closeNow = useCallback(() => void close(), [close]);
  const openNow = useCallback((target: number) => void openChapter(target), [openChapter]);
  useReaderKeys({ reader, mode, direction, chapter, onClose: closeNow, onToggleChrome: toggleChrome, onOpenChapter: openNow });
  const toggleMode = useCallback(() => {
    if (!chapter) return;
    const nextMode = mode === 'vertical' ? 'paged' : 'vertical';
    reopenForMode(nextMode);
    setSeriesMode(chapter.series_id, nextMode);
  }, [chapter, mode, reopenForMode, setSeriesMode]);
  const toggleDirection = useCallback(() => {
    if (!chapter) return;
    reopenForMode(mode);
    setSeriesDirection(chapter.series_id, direction === 'ltr' ? 'rtl' : 'ltr');
  }, [chapter, mode, direction, reopenForMode, setSeriesDirection]);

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
            <Text variant="ui" className="px-6 text-reader-muted" testID="next-failed">
              {t('The next chapter did not load here. Next opens it on its own.')}
            </Text>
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
          darkPaper={prefs.darkPaper}
          start={start}
          endHeight={endHeight}
          renderEnd={renderEnd}
          onPlace={onPlace}
          onTap={toggleChrome}
          onScrollStart={hideChrome}
          onScrollY={recordScrollY}
          onPageLoaded={handlePageLoaded}
        />
      ) : (
        <PagedReader
          key={`p-${direction}-${start.index}-${start.offset}`}
          ref={reader}
          items={items}
          source={source}
          sliceSource={sliceSource}
          width={width}
          height={height}
          maxWidth={prefs.maxWidth}
          rtl={direction === 'rtl'}
          darkPaper={prefs.darkPaper}
          start={start}
          tapToTurn={prefs.tapToTurn}
          renderEnd={renderEnd}
          onPlace={onPlace}
          onTap={toggleChrome}
          onEdge={onEdge}
          onScrollStart={hideChrome}
          onPageLoaded={handlePageLoaded}
        />
      )}

      <ReaderChrome
        place={readingPlace}
        segs={segs}
        shown={chrome}
        mode={mode}
        direction={direction}
        wide={width >= 640}
        insets={insets}
        onClose={closeNow}
        onOpenChapter={openNow}
        onToggleMode={toggleMode}
        onToggleDirection={toggleDirection}
        onSeek={seek}
        onBarHeight={setBarHeight}
      />
    </View>
  );
}
