import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, ArrowRight, BookOpenText, CheckCheck, Rows3, SkipBack, SkipForward } from 'lucide-react-native';
import { AppState, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PagedReader } from '@/components/reader/PagedReader';
import { ReaderHandle, VerticalReader } from '@/components/reader/VerticalReader';
import { ErrorView, Loading } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import type { ChapterDetail, Page } from '@/lib/api';
import { startPage, Zone } from '@/lib/layout';
import { offlineChapter } from '@/lib/offline';
import { usePrefs } from '@/lib/prefs';
import { ProgressSaver } from '@/lib/progress';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

/** The reader is always dark, whatever the app's theme: its chrome uses fixed colours. */
const BAR = 'border-white/10 bg-zinc-950/85';

function ChromeButton({
  icon,
  label,
  onPress,
  disabled,
  testID,
  text,
}: {
  icon: React.ComponentProps<typeof Icon>['as'];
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
        'h-10 flex-row items-center justify-center gap-1.5 rounded-full',
        text ? 'px-3' : 'w-10',
        disabled ? 'opacity-30' : 'active:bg-white/15',
        Platform.select({ web: cn('transition-colors', !disabled && 'hover:bg-white/10') }),
      )}>
      <Icon as={icon} size={19} className="text-zinc-100" />
      {text ? <Text className="text-[13px] font-medium text-zinc-100">{text}</Text> : null}
    </Pressable>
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
      <View className="dark flex-1 bg-zinc-950">
        <ErrorView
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
    <View className="items-center bg-black px-4 pt-10" style={{ paddingBottom: 48 + insets.bottom }}>
      <View className="w-full max-w-[420px] items-center gap-4 rounded-2xl border border-white/10 bg-zinc-900 p-6">
        <Text className="text-xs font-semibold uppercase tracking-wider text-zinc-400">End of {chapter.label}</Text>
        {chapter.next ? (
          <Button
            testID="next-chapter"
            size="lg"
            title={`Next: ${chapter.next.label}`}
            icon={ArrowRight}
            className="w-full"
            onPress={() => void openChapter(chapter.next!.id)}
          />
        ) : (
          <>
            <Icon as={CheckCheck} size={28} className="text-orange-500" />
            <Text className="text-lg font-semibold text-zinc-50">{'You’re all caught up'}</Text>
            <Pressable
              role="button"
              onPress={() => void close()}
              className="h-10 w-full items-center justify-center rounded-lg border border-white/15 active:bg-white/10">
              <Text className="text-sm font-semibold text-zinc-100">Back to the series</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} testID="reader">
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

      {!chrome ? (
        <View pointerEvents="none" className="absolute right-3 rounded-full bg-black/60 px-2.5 py-0.5" style={{ bottom: 8 + insets.bottom }}>
          <Text className="text-xs font-medium text-white" testID="page-indicator-small">
            {page + 1} / {n}
          </Text>
        </View>
      ) : (
        <>
          <View
            className={cn('absolute left-0 right-0 top-0 flex-row items-center gap-2 border-b px-2 pb-2', BAR)}
            style={{ paddingTop: insets.top + 6 }}>
            <ChromeButton icon={ArrowLeft} label="Close the reader" onPress={() => void close()} testID="reader-close" />
            <Pressable className="min-w-0 flex-1" onPress={() => void close()}>
              <Text numberOfLines={1} className="text-[15px] font-semibold text-zinc-50">
                {chapter.series_title}
              </Text>
              <Text numberOfLines={1} className="text-xs text-zinc-400">
                {chapter.label}
                {chapter.title && chapter.title !== chapter.label ? ` · ${chapter.title}` : ''}
                {offline ? ' · offline' : ''}
              </Text>
            </Pressable>
          </View>
          <View pointerEvents="box-none" className="absolute left-0 right-0 items-center px-3" style={{ bottom: insets.bottom + 12 }}>
            <View
              className={cn('w-full flex-row items-center gap-1 rounded-2xl border px-2 py-1.5 shadow-2xl shadow-black', BAR)}
              style={{ maxWidth: 640 }}>
              <ChromeButton
                icon={SkipBack}
                label="Previous chapter"
                disabled={!chapter.prev}
                onPress={() => chapter.prev && void openChapter(chapter.prev.id)}
                testID="prev-chapter"
              />
              <View className="min-w-0 flex-1 gap-1.5 px-2">
                <Text className="text-center text-[13px] font-semibold text-zinc-100" testID="page-indicator">
                  {page + 1} / {n}
                </Text>
                <Progress value={n ? (page + 1) / n : 0} className="h-1 bg-white/15" />
              </View>
              <ChromeButton
                icon={SkipForward}
                label="Next chapter"
                disabled={!chapter.next}
                onPress={() => chapter.next && void openChapter(chapter.next.id)}
                testID="next-chapter-bar"
              />
              <View className="mx-1 h-6 w-px bg-white/15" />
              <ChromeButton
                testID="toggle-mode"
                icon={mode === 'vertical' ? Rows3 : BookOpenText}
                label={mode === 'vertical' ? 'Switch to paged mode' : 'Switch to vertical mode'}
                text={wideBar ? (mode === 'vertical' ? 'Vertical' : 'Paged') : undefined}
                onPress={() => setSeriesMode(chapter.series_id, mode === 'vertical' ? 'paged' : 'vertical')}
              />
              {mode === 'paged' ? (
                <ChromeButton
                  testID="toggle-direction"
                  icon={ArrowLeftRight}
                  label="Change page direction"
                  text={prefs.direction === 'ltr' ? 'L→R' : 'R→L'}
                  onPress={() => update({ direction: prefs.direction === 'ltr' ? 'rtl' : 'ltr' })}
                />
              ) : null}
            </View>
          </View>
        </>
      )}
    </View>
  );
}
