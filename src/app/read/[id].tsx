import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PagedReader } from '@/components/reader/PagedReader';
import { ReaderHandle, VerticalReader } from '@/components/reader/VerticalReader';
import { Button, ErrorView, Icon, IconButton, Loading, T } from '@/components/ui';
import type { ChapterDetail, Page } from '@/lib/api';
import { startPage, Zone } from '@/lib/layout';
import { offlineChapter } from '@/lib/offline';
import { usePrefs } from '@/lib/prefs';
import { ProgressSaver } from '@/lib/progress';
import { useSession } from '@/lib/session';
import { palette } from '@/lib/theme';

const c = palette.dark; // the reader is always dark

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
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <ErrorView
          message={error}
          onRetry={() => {
            setError(null);
            void load();
          }}>
          <Button title="Back" kind="ghost" onPress={() => void close()} style={{ marginTop: 10 }} />
        </ErrorView>
      </View>
    );
  }
  if (!chapter) return <Loading label="Opening chapter" />;

  const mode = modeFor(chapter.series_id);
  const n = chapter.pages.length;

  const footer = (
    <View style={[styles.footer, { paddingBottom: 40 + insets.bottom }]}>
      <T style={{ color: c.muted }}>End of {chapter.label}</T>
      {chapter.next ? (
        <Button testID="next-chapter" title={`Next: ${chapter.next.label}`} icon="arrow-right" onPress={() => void openChapter(chapter.next!.id)} />
      ) : (
        <>
          <T bold style={{ color: c.text }}>{'You’re all caught up'}</T>
          <Button title="Back to the series" kind="secondary" onPress={() => void close()} />
        </>
      )}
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
        <View pointerEvents="none" style={[styles.pill, { bottom: 8 + insets.bottom }]}>
          <T size={12} style={{ color: '#fff' }} testID="page-indicator-small">
            {page + 1} / {n}
          </T>
        </View>
      ) : (
        <>
          <View style={[styles.bar, styles.top, { paddingTop: insets.top + 4, backgroundColor: c.overlay }]}>
            <IconButton icon="arrow-left" label="Close the reader" onPress={() => void close()} color={c.text} testID="reader-close" />
            <Pressable style={{ flex: 1 }} onPress={() => void close()}>
              <T bold numberOfLines={1} style={{ color: c.text }}>
                {chapter.series_title}
              </T>
              <T numberOfLines={1} size={13} style={{ color: c.muted }}>
                {chapter.label}
                {chapter.title && chapter.title !== chapter.label ? ` · ${chapter.title}` : ''}
                {offline ? ' · offline' : ''}
              </T>
            </Pressable>
          </View>
          <View style={[styles.bar, styles.bottom, { paddingBottom: insets.bottom + 6, backgroundColor: c.overlay }]}>
            <IconButton
              icon="skip-previous"
              label="Previous chapter"
              color={chapter.prev ? c.text : c.border}
              onPress={() => chapter.prev && void openChapter(chapter.prev.id)}
              testID="prev-chapter"
            />
            <T style={{ color: c.text, minWidth: 70, textAlign: 'center' }} testID="page-indicator">
              {page + 1} / {n}
            </T>
            <IconButton
              icon="skip-next"
              label="Next chapter"
              color={chapter.next ? c.text : c.border}
              onPress={() => chapter.next && void openChapter(chapter.next.id)}
              testID="next-chapter-bar"
            />
            <View style={{ flex: 1 }} />
            <Pressable
              testID="toggle-mode"
              accessibilityRole="button"
              accessibilityLabel={mode === 'vertical' ? 'Switch to paged mode' : 'Switch to vertical mode'}
              onPress={() => setSeriesMode(chapter.series_id, mode === 'vertical' ? 'paged' : 'vertical')}
              style={styles.modeButton}>
              <Icon name={mode === 'vertical' ? 'gesture-swipe-vertical' : 'book-open-variant'} color={c.text} size={20} />
              <T size={13} style={{ color: c.text }}>
                {mode === 'vertical' ? 'Vertical' : 'Paged'}
              </T>
            </Pressable>
            {mode === 'paged' ? (
              <Pressable
                testID="toggle-direction"
                accessibilityRole="button"
                accessibilityLabel="Change page direction"
                onPress={() => update({ direction: prefs.direction === 'ltr' ? 'rtl' : 'ltr' })}
                style={styles.modeButton}>
                <Icon name={prefs.direction === 'ltr' ? 'arrow-right' : 'arrow-left'} color={c.text} size={20} />
                <T size={13} style={{ color: c.text }}>
                  {prefs.direction === 'ltr' ? 'L→R' : 'R→L'}
                </T>
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  top: { top: 0, paddingBottom: 8 },
  bottom: { bottom: 0, paddingTop: 6 },
  pill: { position: 'absolute', right: 10, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  footer: { alignItems: 'center', gap: 14, paddingTop: 36, paddingHorizontal: 16, backgroundColor: '#000' },
  modeButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 6 },
});
