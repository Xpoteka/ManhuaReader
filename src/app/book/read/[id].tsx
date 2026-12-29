/**
 * Reading a book (1.6.0): EPUB pages (EpubView) or a PDF (PdfView) fill the screen; a tap in the middle shows
 * the bars: Back and the title on top, the contents, text size and colours, and how far in at the bottom,
 * between buttons that turn the page (1.6.1). An EPUB can also be read as one long scroll (1.6.1).
 * The place is saved for the account a moment after each page turn, and when leaving.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { vars } from 'nativewind';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OpeningBook } from '@/domains/books/components/OpeningBook';
import { knownBook } from '@/domains/series/services/known';
import type { EpubPlace, TocItem } from '@/domains/books/components/EpubView';
import type { PdfPlace } from '@/domains/books/components/PdfView';
import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Scrubber } from '@/shared/ui/molecules/Scrubber';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import { BOOK_COLORS } from '@/domains/books/model/looks';
import type { BookDetail, BookPosition } from '@/domains/books/model/types';
import { useReportReaderBars } from '@/domains/books/hooks/playing';
import { resolveEpubUrl } from '@/domains/books/services/epubCache';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';
import { cached, keep } from '@/shared/api/cache';
import { useApi } from '@/shared/api/useApi';
import { ThemeChoiceContext } from '@/shared/lib/themeChoice';
import { tokensOf } from '@/shared/lib/tokens';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';

// Code-split epub.js and pdf.js (~2.2 MB combined) so opening an EPUB never downloads PDF.js and vice versa.
const LazyEpubView = lazy(() => import('@/domains/books/components/EpubView'));
const LazyPdfView = lazy(() => import('@/domains/books/components/PdfView'));

/** The longest a book waits for the server to say where the reader is, when the device has the book's page (ms). */
const PLACE_WAIT_MS = 2_500;

export default function ReadBook() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookId = Number(id);
  const { client } = useSession();
  const { prefs, update } = usePrefs();
  const { data, error, loading, checked } = useApi(`book-${bookId}`, (cl) => cl.book(bookId), 0);
  // until it is here: the cover and title the list knew (1.46.0)
  const known = useMemo(() => data ?? knownBook(client, bookId), [data, client, bookId]);
  const [chrome, setChrome] = useState(true);
  // an audiobook playing meanwhile: its mini player shows with the bars, above the bottom one
  const [barHeight, setBarHeight] = useState(0);
  useReportReaderBars(chrome, barHeight);
  const [sheet, setSheet] = useState<'toc' | 'look' | null>(null);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [goto, setGoto] = useState<{ to: string | number; n: number } | null>(null);
  const [turn, setTurn] = useState<{ dir: number; n: number } | null>(null);
  const [pdfGoto, setPdfGoto] = useState<{ page: number; n: number } | null>(null);
  const [place, setPlace] = useState<{ fraction: number; label: string | null; position: BookPosition; done: boolean } | null>(null);
  const [pdfPages, setPdfPages] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [cachedEpubUrl, setCachedEpubUrl] = useState<string | null>(null);
  const pendingSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(place);
  useEffect(() => {
    latest.current = place;
  }, [place]);
  // the place the book opened at: the server's, fixed once (later saves must not move the page)
  const [start, setStart] = useState<BookPosition | null | undefined>(undefined);
  // What the device kept may be from before another device read on: the server says first, for as long as
  // a reader would wait (1.46.0).
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), PLACE_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, when the book first loads
    if (data && start === undefined && (checked || waited)) setStart(data.progress && !data.progress.completed ? (data.progress.position ?? null) : null);
  }, [data, start, checked, waited]);

  // hide the bars a moment after opening
  useEffect(() => {
    const t = setTimeout(() => setChrome(false), 2500);
    return () => clearTimeout(t);
  }, []);

  const updateBookCache = useCallback(
    (p: NonNullable<typeof place>) => {
      if (!client) return;
      const key = `book-${bookId}`;
      const hit = cached<BookDetail>(client, key);
      if (!hit) return;
      keep(client, key, {
        ...hit.data,
        progress: { position: p.position, fraction: p.fraction, completed: p.done, updated_at: new Date().toISOString() },
      });
    },
    [client, bookId],
  );

  const flush = useCallback(() => {
    if (pendingSave.current && latest.current) {
      clearTimeout(pendingSave.current);
      pendingSave.current = null;
      const p = latest.current;
      updateBookCache(p);
      void client?.saveBookProgress(bookId, { position: p.position, fraction: p.fraction, completed: p.done }, true).catch(() => {});
    }
  }, [client, bookId, updateBookCache]);

  const saveSoon = useCallback(
    (p: NonNullable<typeof place>) => {
      setPlace(p);
      latest.current = p;
      if (pendingSave.current) clearTimeout(pendingSave.current);
      pendingSave.current = setTimeout(() => {
        pendingSave.current = null;
        updateBookCache(p);
        void client?.saveBookProgress(bookId, { position: p.position, fraction: p.fraction, completed: p.done }).catch(() => {});
      }, 1500);
    },
    [client, bookId, updateBookCache],
  );

  const onEpubPlace = useCallback(
    async (p: EpubPlace) => {
      saveSoon({
        fraction: p.fraction,
        label: p.chapter,
        position: { cfi: p.cfi, chapter: p.chapter ?? undefined },
        done: p.atEnd,
      });
    },
    [saveSoon],
  );
  const onPdfPlace = useCallback(
    async (p: PdfPlace) => {
      setPdfPages(p.pages);
      saveSoon({ fraction: p.fraction, label: t('Page {n} of {pages}', { n: p.page + 1, pages: p.pages }), position: { page: p.page }, done: p.fraction >= 1 });
    },
    [saveSoon],
  );
  const onToc = useCallback(async (items: TocItem[]) => setToc(items), []);
  const onTap = useCallback(async () => setChrome((v) => !v), []);
  const onBars = useCallback(async (show: boolean) => setChrome(show), []);
  const onReaderError = useCallback(async (m: string) => setFailed(m), []);

  // leaving, or the app or tab going to the background: save what is waiting (1.6.2: also on the background)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st !== 'active' && flush());
    if (Platform.OS === 'web') globalThis.addEventListener?.('pagehide', flush);
    return () => {
      sub.remove();
      if (Platform.OS === 'web') globalThis.removeEventListener?.('pagehide', flush);
      flush();
    };
  }, [flush]);

  // Cache active EPUB locally (LRU 3) so opening & page turns stay offline with zero radio wakeups
  const epubFileIndex = data?.format === 'epub' ? data.files.findIndex((f) => f.format === 'epub') : -1;
  const epubRemoteUrl = data && client && epubFileIndex >= 0 ? client.bookFileUrl(data.id, epubFileIndex) : null;
  useEffect(() => {
    if (!data || !epubRemoteUrl) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear when not an EPUB
      setCachedEpubUrl(null);
      return;
    }
    let live = true;
    let release = () => {};
    void resolveEpubUrl(data.id, epubRemoteUrl).then((resolved) => {
      if (!live) {
        resolved.release();
        return;
      }
      release = resolved.release;
      setCachedEpubUrl(resolved.url);
    });
    return () => {
      live = false;
      release();
    };
  }, [data, epubRemoteUrl]);

  // everything here is in the page's colours, the bars and sheets too (1.51.0)
  const page = BOOK_COLORS[prefs.bookTheme];
  const ink = useMemo(() => vars(tokensOf(page)), [page]);
  const opening = known ? <OpeningBook b={known} label={t('Opening the book')} bg={page.bg} fg={page.text} /> : <Loading label={t('Opening the book')} />;
  if (error && !data) return <ErrorView title={t('The book did not load')} message={error} onRetry={() => router.back()} />;
  if (loading || start === undefined) return opening;
  if (!data || !client) return null;
  const b = data;
  const fileIndex = b.files.findIndex((f) => f.format === b.format);
  if (fileIndex < 0 || (b.format !== 'epub' && b.format !== 'pdf')) {
    return <ErrorView title={t('Can\'t open this book here')} message={t('Download it from the book\'s page for another app.')} onRetry={() => router.back()} />;
  }
  const url = client.bookFileUrl(b.id, fileIndex);
  const theme = prefs.bookTheme;
  const back = () => {
    flush();
    if (router.canGoBack()) router.back();
    else router.replace(`/book/${b.id}`);
  };

  // the buttons beside the progress line turn an EPUB's pages (a PDF and an EPUB read as a scroll scroll instead)
  const turns = b.format === 'epub' && prefs.bookFlow === 'pages';
  const fraction = place?.fraction ?? b.progress?.fraction ?? 0;
  const turnPage = (dir: number) => setTurn({ dir, n: Date.now() });

  return (
    <View className="flex-1" style={{ backgroundColor: b.format === 'pdf' ? '#2a2927' : page.bg }} testID="book-reader">
      {/* The same space with and without the bars, which lie over the text: a page of another height is laid out
          again, and the text slid back a little each time (1.47.0). */}
      <View className="flex-1" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {failed ? (
          <ErrorView title={t('This book did not open')} message={failed} onRetry={back} />
        ) : (
          <Suspense fallback={opening}>
            {b.format === 'epub' ? (
              cachedEpubUrl ? (
                <LazyEpubView
                  url={cachedEpubUrl}
                  cacheKey={client.url(`/api/books/${b.id}/files/${fileIndex}`)}
                  start={start?.cfi ?? null}
                  fontSize={prefs.bookFont}
                  theme={theme}
                  flow={prefs.bookFlow}
                  goto={goto}
                  turn={turn}
                  onPlace={onEpubPlace}
                  onToc={onToc}
                  onTap={onTap}
                  onBars={onBars}
                  onError={onReaderError}
                  dom={{ style: { flex: 1 }, scrollEnabled: false, bounces: false }}
                />
              ) : (
                opening
              )
            ) : (
              <LazyPdfView
                url={url}
                start={start?.page ?? 0}
                goto={pdfGoto}
                night={theme === 'night'}
                onPlace={onPdfPlace}
                onTap={onTap}
                onError={onReaderError}
                dom={{ style: { flex: 1 } }}
              />
            )}
          </Suspense>
        )}
      </View>
      {/* the clock is on the page: dark on Paper and Sepia, light on Night and around a PDF */}
      <StatusBar style={theme === 'night' || (b.format === 'pdf' && !chrome) ? 'light' : 'dark'} />
      <ThemeChoiceContext.Provider value={theme === 'night' ? 'dark' : 'light'}>
        {chrome ? (
          <View className="absolute inset-0" style={ink} pointerEvents="box-none">
            <View className="absolute inset-x-0 top-0 border-b-hairline border-border bg-background" style={{ paddingTop: insets.top }}>
              <View className="h-14 flex-row items-center gap-2 px-3">
                <IconButton icon="back" label={t('Back')} onPress={back} testID="reader-back" />
                <View className="min-w-0 flex-1">
                  <Text variant="subheading" numberOfLines={1}>
                    {b.title}
                  </Text>
                  {place?.label ? (
                    <Text variant="caption" numberOfLines={1} className="text-muted-foreground" testID="reader-place">
                      {place.label}
                    </Text>
                  ) : null}
                </View>
                {b.format === 'epub' && toc.length ? <IconButton icon="rows" label={t('Contents')} onPress={() => setSheet('toc')} testID="reader-toc" /> : null}
                <IconButton icon="settings" label={t('Text and colours')} onPress={() => setSheet('look')} testID="reader-look" />
              </View>
            </View>
            <View
              onLayout={(e) => setBarHeight(Math.round(e.nativeEvent.layout.height))}
              className="absolute inset-x-0 bottom-0 gap-2 border-t-hairline border-border bg-background px-5 pt-3"
              style={{ paddingBottom: insets.bottom + 12 }}>
              <View className="flex-row items-center gap-3">
                {turns ? <IconButton icon="back" label={t('Previous page')} onPress={() => turnPage(-1)} testID="page-prev" /> : null}
                <View className="flex-1">
                  {pdfPages ? (
                    <Scrubber
                      testID="reader-progress"
                      label={t('Page')}
                      index={place?.position.page ?? 0}
                      count={pdfPages}
                      say={(i) => t('Page {n} of {pages}', { n: i + 1, pages: pdfPages })}
                      toneColor={page.toneStrong}
                      onSeek={(to) => setPdfGoto({ page: to, n: Date.now() })}
                    />
                  ) : (
                    <Scrubber
                      testID="reader-progress"
                      label={t('Place in the book')}
                      index={Math.round(fraction * 100)}
                      count={101}
                      say={(i) => t('{v}% of the book', { v: i })}
                      toneColor={page.toneStrong}
                      onSeek={(to) => setGoto({ to: to / 100, n: Date.now() })}
                    />
                  )}
                  <Text variant="caption" className="text-muted-foreground" testID="reader-percent">{t('{v}% of the book', { v: Math.round(fraction * 100) })}</Text>
                </View>
                {turns ? <IconButton icon="forward" label={t('Next page')} onPress={() => turnPage(1)} testID="page-next" /> : null}
              </View>
            </View>
          </View>
        ) : null}
        <SheetFrame visible={sheet === 'toc'} onClose={() => setSheet(null)} testID="toc-sheet" tokens={ink}>
          <Text variant="subheading" className="px-5 pb-2 pt-4">{t('Contents')}</Text>
          <SheetScroll style={{ maxHeight: 460 }} contentContainerStyle={{ paddingBottom: 16 }}>
            {toc.map((t, i) => (
              <Pressable
                key={`${t.href}-${i}`}
                testID={`toc-${i}`}
                onPress={() => {
                  setGoto({ to: t.href, n: Date.now() });
                  setSheet(null);
                  setChrome(false);
                }}
                className="border-b-hairline border-border py-3 pr-5 active:bg-accent"
                style={{ paddingLeft: 20 + t.depth * 16 }}>
                <Text numberOfLines={2} className={cn('font-sans text-sm', place?.label === t.label && 'font-strong text-seal')}>
                  {t.label}
                </Text>
              </Pressable>
            ))}
          </SheetScroll>
        </SheetFrame>
        <SheetFrame visible={sheet === 'look'} onClose={() => setSheet(null)} testID="look-sheet" tokens={ink}>
          <View className="gap-5 p-5">
            <Text variant="subheading">{t('Text and colours')}</Text>
            {b.format === 'epub' ? (
              <Segmented
                value={prefs.bookFlow}
                onChange={(v) => update({ bookFlow: v })}
                label={t('Reading')}
                options={[
                  { value: 'pages', label: t('Pages'), testID: 'flow-pages' },
                  { value: 'scroll', label: t('Scroll'), testID: 'flow-scroll' },
                ]}
              />
            ) : null}
            {b.format === 'epub' ? (
              <View className="flex-row items-center gap-3">
                <Button variant="outline" size="sm" title="A−" testID="font-smaller" onPress={() => update({ bookFont: Math.max(70, prefs.bookFont - 10) })} />
                <Text variant="ui-strong" className="w-14 text-center" testID="font-size">
                  {prefs.bookFont}%
                </Text>
                <Button variant="outline" size="sm" title="A+" testID="font-bigger" onPress={() => update({ bookFont: Math.min(200, prefs.bookFont + 10) })} />
              </View>
            ) : null}
            <Segmented
              value={theme}
              onChange={(v) => update({ bookTheme: v })}
              label={t('Page colours')}
              options={[
                { value: 'paper', label: t('Paper'), testID: 'theme-paper' },
                { value: 'sepia', label: t('Sepia'), testID: 'theme-sepia' },
                { value: 'night', label: t('Night'), testID: 'theme-night' },
              ]}
            />
            {b.format === 'pdf' && b.pages ? (
              <View className="flex-row flex-wrap gap-2">
                <Button variant="outline" size="sm" title={t('First page')} onPress={() => setPdfGoto({ page: 0, n: Date.now() })} />
                <Button variant="outline" size="sm" title={t('Last page')} onPress={() => setPdfGoto({ page: b.pages! - 1, n: Date.now() })} />
              </View>
            ) : null}
          </View>
        </SheetFrame>
      </ThemeChoiceContext.Provider>
    </View>
  );
}
