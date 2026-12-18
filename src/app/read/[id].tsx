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
import type { ChapterDetail } from '@/domains/reader/model/types';
import type { SeriesDetail } from '@/domains/series/model/types';
import { useDownloadsActions } from '@/domains/reader/hooks/downloads';
import { createReadingPlace } from '@/domains/reader/hooks/readingPlace';
import { usePageSources } from '@/domains/reader/hooks/usePageSources';
import { useReaderKeys } from '@/domains/reader/hooks/useReaderKeys';
import { chaptersToDrop, itemOf, Place, placeAfterDrop, segEndsOf, startPlace, StripItem, stripItems } from '@/domains/reader/model/layout';
import { offlineChapter } from '@/domains/reader/services/offline';
import { forgetOldPages } from '@/domains/reader/services/pictureCache';
import { useReportReaderBars } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { ProgressSaver } from '@/domains/reader/services/progress';
import { useSession } from '@/shared/session/session';
import { readerColors } from '@/shared/lib/theme';
import { t } from '@/shared/i18n/i18n';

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

/** A chapter open in the reader, and whether it comes from this device (downloaded) or the server. */
type Seg = { chapter: ChapterDetail; offline: boolean };

/** Quiet time after scrolling before chapters read long ago leave the strip (ms). */
const TRIM_AFTER_MS = 1_500;
/** Time the screen gets to let go of the pages before the reader is left (ms). */
const LET_GO_MS = 150;

/** The height of an end card in the vertical strip (it is drawn at this size, so the strip knows it in advance). */
const END_HEIGHT = 420;
/** Closing or changing chapter waits this long at most for the progress to reach the server (ms); the rest is kept on the device. */
const SAVE_WAIT_MS = 2_000;

function Reader({ chapterId, onFollow }: { chapterId: number; onFollow: (chapterId: number) => void }) {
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
      setCurSeg(0);
      readingPlace.set({ seg: 0, page: at.page });
      setStart({ index: at.page, offset: at.offset });
      if (seg.offline) {
        // fresher neighbours from the server when it is reachable
        client
          ?.chapter(chapterId)
          .then((remote) =>
            setSegs((s) =>
              s.map((x, i) => (i === 0 ? { ...x, chapter: { ...x.chapter, series_type: remote.series_type ?? x.chapter.series_type, progress: remote.progress, prev: remote.prev, next: remote.next } } : x)),
            ),
          )
          .catch(() => {});
      }
    } catch (e) {
      setError(handleError(e));
    }
  }, [chapterId, client, fetchChapter, handleError, readingPlace]);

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
      setCurSeg(reading.seg);
      readingPlace.set({ seg: reading.seg, page: rPage });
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

  const shownPoints = prefs.maxWidth ? Math.min(width, prefs.maxWidth) : width;
  const { source, onPageLoaded } = usePageSources({ client, segs, items, shownPoints, place: readingPlace });

  // pages of older chapters read online leave the phone when advancing during binge reading and when the reader closes
  useEffect(() => {
    if (curSeg >= 2 || generation > 0) void forgetOldPages().catch(() => 0);
  }, [curSeg, generation]);
  useEffect(() => () => void forgetOldPages().catch(() => 0), []);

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
      await saver?.flushWithin(SAVE_WAIT_MS);
      await letGo();
      router.replace(`/read/${target}`);
    },
    [saver, letGo],
  );

  // a server that doesn't answer must not hold the reader open: the unsent progress stays on the device
  const close = useCallback(async () => {
    await saver?.flushWithin(SAVE_WAIT_MS);
    await letGo();
    const ch = segs[curSeg]?.chapter ?? segs[0]?.chapter;
    if (router.canGoBack()) router.back();
    else if (ch) router.replace(`/series/${ch.series_id}`);
    else router.replace('/');
  }, [saver, segs, curSeg, letGo]);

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

  const chapter = segs[curSeg]?.chapter ?? null;
  // the series' kind picks how the reader starts (Settings, Reading); the chapter says it (1.36.0), older servers don't
  const { mode, direction } = chapter ? setupFor(chapter.series_id, chapter.series_type) : { mode: 'vertical' as const, direction: 'ltr' as const };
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

  /** Switching mode or direction opens the other reader at the same place. */
  const reopenHere = useCallback(() => {
    const p = place.current;
    if (p) setStart({ index: p.index, offset: p.offset });
  }, []);

  const closeNow = useCallback(() => void close(), [close]);
  const openNow = useCallback((target: number) => void openChapter(target), [openChapter]);
  useReaderKeys({ reader, mode, direction, chapter, onClose: closeNow, onToggleChrome: toggleChrome, onOpenChapter: openNow });
  const toggleMode = useCallback(() => {
    if (!chapter) return;
    reopenHere();
    setSeriesMode(chapter.series_id, mode === 'vertical' ? 'paged' : 'vertical');
  }, [chapter, mode, reopenHere, setSeriesMode]);
  const toggleDirection = useCallback(() => {
    if (!chapter) return;
    reopenHere();
    setSeriesDirection(chapter.series_id, direction === 'ltr' ? 'rtl' : 'ltr');
  }, [chapter, direction, reopenHere, setSeriesDirection]);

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
          key={`p-${direction}-${start.index}-${start.offset}`}
          ref={reader}
          items={items}
          source={source}
          width={width}
          height={height}
          maxWidth={prefs.maxWidth}
          rtl={direction === 'rtl'}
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
        onBarHeight={setBarHeight}
      />
    </View>
  );
}
