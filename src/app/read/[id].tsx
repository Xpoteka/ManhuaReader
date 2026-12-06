import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PagedReader } from '@/components/reader/PagedReader';
import { ReaderHandle, VerticalReader } from '@/components/reader/VerticalReader';
import { ErrorView, Loading } from '@/components/states';
import { SealMark } from '@/components/ui/seal';
import { Stamp } from '@/components/ui/stamp';
import { DotRow } from '@/components/ui/tone';
import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { ChapterDetail, Page, SeriesDetail } from '@/lib/api';
import { useDownloads } from '@/lib/downloads';
import { startOfWeek } from '@/lib/home';
import { startPage, Zone } from '@/lib/layout';
import { offlineChapter } from '@/lib/offline';
import { usePrefs } from '@/lib/prefs';
import { ProgressSaver } from '@/lib/progress';
import { useSession } from '@/lib/session';
import { readerColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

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

/** Where this chapter stands in its series, for the end card. */
function standing(series: SeriesDetail | null, chapterId: number) {
  if (!series) return null;
  const list = series.chapter_list;
  const at = list.findIndex((c) => c.id === chapterId);
  if (at < 0) return null;
  const read = list.filter((c, i) => i === at || c.progress?.completed).length;
  const from = Math.max(0, Math.min(at - 5, list.length - 10));
  const dots = list.slice(from, from + 10).map((c, i) => from + i === at || !!c.progress?.completed);
  return { read, total: list.length, title: series.title, dots };
}

/**
 * The EndCard: after the last page. The chapter is stamped read, its place in the series as dots, then
 * "To be continued" and the next chapter, or "You're caught up". The tally counts this week's chapters.
 */
function EndCard({
  chapter,
  series,
  tally,
  onNext,
  onClose,
  bottom,
}: {
  chapter: ChapterDetail;
  series: SeriesDetail | null;
  tally: number | null;
  onNext: () => void;
  onClose: () => void;
  bottom: number;
}) {
  const st = standing(series, chapter.id);
  const caughtUp = !chapter.next;
  return (
    <View testID="end-card" className="items-start gap-4 bg-reader px-6 pt-8" style={{ paddingBottom: 48 + bottom }}>
      <View className="w-full max-w-[420px] flex-row items-center gap-4">
        <SealMark size={56} className="border-reader" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-strong text-[15px] leading-5 text-reader-foreground">{chapter.label}, read</Text>
          {st ? (
            <Text variant="ui" className="text-reader-muted">
              {st.read === st.total ? `All ${st.total} chapters of ${st.title}` : `${st.read} of ${st.total} chapters in ${st.title}`}
            </Text>
          ) : null}
          {st ? (
            <View className="mt-1 flex-row gap-1.5" accessibilityLabel={`${st.read} of ${st.total} read`}>
              {st.dots.map((read, i) => (
                <View key={i} className={cn('h-2.5 w-2.5 rounded-full', read ? 'bg-seal' : 'border border-dashed border-reader-muted')} />
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <Text className="font-display text-[40px] leading-[48px] text-reader-foreground" role="heading">
        {caughtUp ? 'You’re caught up' : 'To be continued'}
      </Text>
      <View className="w-full max-w-[420px] gap-3">
        {caughtUp ? (
          <>
            <Button testID="find-new" size="lg" variant="outline" className="border-reader-foreground bg-transparent" onPress={() => router.navigate('/library')}>
              <Text className="text-reader-foreground">Find something new</Text>
            </Button>
            <Button variant="link" className="self-start" onPress={onClose} testID="back-to-series">
              <Text className="text-reader-foreground">Back to the series</Text>
            </Button>
          </>
        ) : (
          <Button testID="next-chapter" size="lg" variant="read" title={`Next: ${chapter.next!.label}`} icon="play" onPress={onNext} />
        )}
      </View>
      {tally !== null ? (
        <View className="flex-row items-center gap-2" testID="week-tally">
          <Stamp size="sm" count={tally} className="border-reader" label={`${tally} this week`} />
          <Text variant="ui" className="text-reader-muted">
            {tally === 1 ? 'chapter' : 'chapters'} this week
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export default function ReaderRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // a new chapter is a fresh reader (Next chapter replaces the route with another id)
  return <Reader key={id} chapterId={Number(id)} />;
}

function Reader({ chapterId }: { chapterId: number }) {
  const { client, handleError } = useSession();
  const { prefs, modeFor, setSeriesMode, update } = usePrefs();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [chapter, setChapter] = useState<ChapterDetail | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [series, setSeries] = useState<SeriesDetail | null>(null);
  const [tally, setTally] = useState<number | null>(null);
  const [endShown, setEndShown] = useState(false);
  const downloads = useDownloads();
  const reader = useRef<ReaderHandle>(null);
  const saver = useMemo(() => (client ? new ProgressSaver(client) : null), [client]);

  // ---------------------------------------------------------------- load

  const load = useCallback(async () => {
    const show = (ch: ChapterDetail) => {
      setPage(startPage(ch.progress?.page, ch.pages.length, ch.progress?.completed));
      setChapter(ch);
    };
    const local = await offlineChapter(chapterId);
    if (local) {
      setOffline(true);
      show(local);
      // fresher progress and neighbours from the server when it is reachable
      client
        ?.chapter(chapterId)
        .then((remote) => setChapter((cur) => (cur ? { ...cur, progress: remote.progress, prev: remote.prev, next: remote.next } : cur)))
        .catch(() => {});
      return;
    }
    try {
      setOffline(false);
      show(await client!.chapter(chapterId));
    } catch (e) {
      setError(handleError(e));
    }
  }, [chapterId, client, handleError]);

  useEffect(() => {
    // load() only sets state after awaiting the chapter (from storage or the server)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // ---------------------------------------------------------------- progress

  useEffect(() => {
    if (!chapter || !saver) return;
    saver.record(chapter.id, page, chapter.pages.length);
  }, [chapter, page, saver]);

  // The last page: the chapter is finished. Fetch what the end card shows (the series, the week's tally).
  const atEnd = !!chapter && chapter.pages.length > 0 && page >= chapter.pages.length - 1;
  const { markFinished } = downloads;
  useEffect(() => {
    if (!atEnd || !chapter || !client) return;
    markFinished(chapter.id);
    let live = true;
    client.series(chapter.series_id).then((s) => live && setSeries(s)).catch(() => {});
    client
      .week(startOfWeek())
      .then((w) => live && setTally(w.read.length + (w.read.some((r) => r.chapter_id === chapter.id) ? 0 : 1)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [atEnd, chapter, client, markFinished]);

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

  // ---------------------------------------------------------------- screen on, prefetch

  useEffect(() => {
    if (!prefs.keepAwake || Platform.OS === 'web') return;
    void activateKeepAwakeAsync('reader').catch(() => {});
    return () => void deactivateKeepAwake('reader').catch(() => {});
  }, [prefs.keepAwake]);

  const source = useCallback(
    (p: Page) => (offline ? { uri: p.url } : { uri: client!.imageUrl(p.url), cacheKey: client!.url(p.url) }),
    [offline, client],
  );

  useEffect(() => {
    if (!chapter || offline || !client) return;
    const ahead = chapter.pages.slice(page + 1, page + 4).map((p) => client.imageUrl(p.url));
    if (ahead.length) void Image.prefetch(ahead, 'disk').catch(() => {});
  }, [chapter, page, offline, client]);

  // ---------------------------------------------------------------- navigation

  const openChapter = useCallback(
    async (target: number) => {
      await saver?.flush();
      router.replace(`/read/${target}`);
    },
    [saver],
  );

  const close = useCallback(async () => {
    await saver?.flush();
    if (router.canGoBack()) router.back();
    else if (chapter) router.replace(`/series/${chapter.series_id}`);
    else router.replace('/');
  }, [saver, chapter]);

  const onTap = useCallback((zone: Zone) => {
    if (zone === 'menu') setChrome((v) => !v);
    else reader.current?.go(zone);
  }, []);

  const onEdge = useCallback(
    (dir: 'prev' | 'next') => {
      const target = dir === 'next' ? chapter?.next : chapter?.prev;
      if (target) void openChapter(target.id);
      else if (dir === 'next') setEndShown(true);
      else setChrome(true);
    },
    [chapter, openChapter],
  );

  // keyboard on the web and with hardware keyboards on tablets
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      const rtl = prefs.direction === 'rtl';
      if (e.key === 'Escape') void close();
      else if (e.key === 'm') setChrome((v) => !v);
      else if (modeFor(chapter?.series_id ?? -1) === 'paged') {
        if (e.key === 'ArrowRight') reader.current?.go(rtl ? 'prev' : 'next');
        else if (e.key === 'ArrowLeft') reader.current?.go(rtl ? 'next' : 'prev');
        else return;
        e.preventDefault();
      } else if (e.key === 'ArrowRight' && chapter?.next) void openChapter(chapter.next.id);
      else if (e.key === 'ArrowLeft' && chapter?.prev) void openChapter(chapter.prev.id);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [prefs.direction, modeFor, chapter, close, openChapter]);

  // ---------------------------------------------------------------- render

  if (error) {
    return (
      <View className="flex-1 bg-background">
        <ErrorView
          title="The chapter did not open"
          message={error}
          onRetry={() => {
            setError(null);
            void load();
          }}>
          <Button title="Back" variant="outline" onPress={() => void close()} />
        </ErrorView>
      </View>
    );
  }
  if (!chapter) return <Loading label="Opening chapter" />;

  const mode = modeFor(chapter.series_id);
  const n = chapter.pages.length;
  const wideBar = width >= 640;

  const footer = (
    <EndCard
      chapter={chapter}
      series={series}
      tally={tally}
      bottom={insets.bottom}
      onNext={() => chapter.next && void openChapter(chapter.next.id)}
      onClose={() => void close()}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: readerColors.bg }} testID="reader">
      <StatusBar hidden={!chrome} style="light" />
      {n === 0 ? (
        <ErrorView message="This chapter has no pages." />
      ) : mode === 'vertical' ? (
        <VerticalReader
          key={`v-${chapter.id}`}
          ref={reader}
          pages={chapter.pages}
          source={source}
          width={width}
          height={height}
          maxWidth={prefs.maxWidth}
          gap={prefs.gap}
          start={page}
          tapToTurn={prefs.tapToTurn}
          onPage={setPage}
          onTap={onTap}
          onScrollStart={() => setChrome(false)}
          footer={footer}
        />
      ) : (
        <PagedReader
          key={`p-${chapter.id}-${prefs.direction}`}
          ref={reader}
          pages={chapter.pages}
          source={source}
          width={width}
          height={height}
          rtl={prefs.direction === 'rtl'}
          start={page}
          tapToTurn={prefs.tapToTurn}
          onPage={setPage}
          onTap={onTap}
          onEdge={onEdge}
          onScrollStart={() => setChrome(false)}
        />
      )}

      {endShown && mode === 'paged' ? (
        <Pressable className="absolute inset-0 justify-end bg-black/70" onPress={() => setEndShown(false)} accessibilityLabel="Back to the page">
          {footer}
        </Pressable>
      ) : null}

      {!chrome ? (
        <View
          pointerEvents="none"
          className="absolute rounded-full bg-black/60 px-2.5 py-0.5"
          style={{ bottom: 8 + insets.bottom, [prefs.direction === 'rtl' && mode === 'paged' ? 'left' : 'right']: 12 }}>
          <Text variant="caption-strong" className="text-reader-foreground" testID="page-indicator-small">
            {page + 1} / {n}
          </Text>
        </View>
      ) : (
        <>
          <View
            className="absolute left-0 right-0 top-0 flex-row items-center gap-2 border-b-hairline border-white/10 bg-reader-chrome px-2 pb-2"
            style={{ paddingTop: insets.top + 8 }}>
            <ChromeButton icon="back" label="Close the reader" onPress={() => void close()} testID="reader-close" />
            <Pressable className="min-w-0 flex-1" onPress={() => void close()}>
              <Text numberOfLines={1} className="font-strong text-[15px] leading-5 text-reader-foreground">
                {chapter.series_title}
              </Text>
              <Text numberOfLines={1} variant="caption" className="text-reader-muted">
                {chapter.title && chapter.title !== chapter.label ? `${chapter.label}, ${chapter.title}` : chapter.label}
                {offline ? ', on this device' : ''}
              </Text>
            </Pressable>
          </View>
          <View
            className="absolute bottom-0 left-0 right-0 flex-row items-center gap-1 border-t-hairline border-white/10 bg-reader-chrome px-2 pt-2"
            style={{ paddingBottom: insets.bottom + 8 }}>
            <ChromeButton
              icon="skip-back"
              label="Previous chapter"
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
              label="Next chapter"
              disabled={!chapter.next}
              onPress={() => chapter.next && void openChapter(chapter.next.id)}
              testID="next-chapter-bar"
            />
            <View className="mx-1 h-6 w-px bg-white/15" />
            <ChromeButton
              testID="toggle-mode"
              icon={mode === 'vertical' ? 'rows' : 'pages'}
              label={mode === 'vertical' ? 'Vertical, switch to paged' : 'Paged, switch to vertical'}
              text={wideBar ? (mode === 'vertical' ? 'Vertical' : 'Paged') : undefined}
              onPress={() => setSeriesMode(chapter.series_id, mode === 'vertical' ? 'paged' : 'vertical')}
            />
            {mode === 'paged' ? (
              <ChromeButton
                testID="toggle-direction"
                icon="swap"
                label={prefs.direction === 'ltr' ? 'Left to right, change direction' : 'Right to left, change direction'}
                text={wideBar ? (prefs.direction === 'ltr' ? 'Left to right' : 'Right to left') : undefined}
                onPress={() => update({ direction: prefs.direction === 'ltr' ? 'rtl' : 'ltr' })}
              />
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}
