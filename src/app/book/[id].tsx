/**
 * A book or audiobook (1.6.0): the cover, who wrote (and reads) it, its series, the Obi that opens it where
 * the reader left off, My library, what it is about, an audiobook's chapters, the same book in the other
 * form, the rest of its series here, and its files to download.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookCover, BookTile, openHref } from '@/domains/books/components/BookTile';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { SeriesTile, Strip } from '@/domains/series/components/SeriesCard';
import { removalQuestion } from '@/domains/library/model/library';
import { Sheet, type SheetAction, useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Badge } from '@/shared/ui/atoms/badge';
import { Balloon, useToast } from '@/shared/ui/molecules/balloon';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Icon } from '@/shared/ui/atoms/icon';
import { Progress, Skeleton } from '@/shared/ui/atoms/misc';
import { Obi } from '@/shared/ui/molecules/obi';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Text } from '@/shared/ui/atoms/text';
import type { BookDetail } from '@/domains/books/model/types';
import { formatLabel, names, seriesLine } from '@/domains/books/model/books';
import { chapterAt, clock, lengthText } from '@/domains/books/hooks/player';
import { useMiniPlayerSpace, usePlayerActions, usePlayingBook, usePlayingChapter } from '@/domains/books/hooks/playing';
import { useSession } from '@/shared/session/session';
import { useApi } from '@/shared/api/useApi';
import { cn } from '@/shared/lib/utils';
import { bookFromCard, knownBook } from '@/domains/series/services/known';
import { useShown } from '@/shared/lib/useShown';
import { useCountOpen } from '@/domains/series/hooks/opened';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

function size(bytes: number): string {
  if (bytes >= 1e9) return t('{n} GB', { n: (bytes / 1e9).toFixed(1) });
  if (bytes >= 1e6) return t('{round} MB', { round: Math.round(bytes / 1e6) });
  return t('{max} kB', { max: Math.max(1, Math.round(bytes / 1e3)) });
}

/** What the Obi says: where to pick up, or how to start. */
function obiFor(b: BookDetail, playingHere: boolean): { label: string; meta?: string; quiet?: boolean } | null {
  const p = b.progress;
  if (b.kind === 'audiobook') {
    if (playingHere) return { label: t('Playing now'), meta: t('Open the player') };
    if (p?.completed) return { label: t('Finished. Listen again'), quiet: true };
    if (p && p.fraction > 0)
      return { label: t('Continue listening'), meta: b.duration ? t('{time} left', { time: lengthText(b.duration * (1 - p.fraction)) }) : `${Math.round(p.fraction * 100)}%` };
    return { label: t('Start listening'), meta: lengthText(b.duration) ?? undefined };
  }
  if (!b.format) return null;
  if (p?.completed) return { label: t('Finished. Read again'), quiet: true };
  if (p && p.fraction > 0) return { label: t('Continue reading'), meta: t('{round}% read', { round: Math.round(p.fraction * 100) }) };
  return { label: t('Start reading'), meta: b.pages ? tn('{n} pages', b.pages) : formatLabel(b) };
}

export default function BookScreen() {
  useLanguageStamp(); // its texts follow the language
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookId = Number(id);
  const { client, handleError, account } = useSession();
  useCountOpen('book', bookId);
  const playingBook = usePlayingBook();
  const playingChapter = usePlayingChapter();
  const playerActions = usePlayerActions();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const [menu, setMenu] = useState<SheetAction[] | null>(null);
  const [more, setMore] = useState(false);
  const { data, error, loading, refreshing, reload, setData } = useApi(`book-${bookId}`, (cl) => cl.book(bookId));

  // until it is here: the page as the list it was opened from knows it (1.46.0)
  const known = useMemo(() => {
    const card = data ? null : knownBook(client, bookId);
    return card ? bookFromCard(card) : null;
  }, [data, client, bookId]);
  useShown('book', !!data || !!known);

  if (loading && !known) return <Loading label={t('Opening the book')} />;
  if (error && !data) return <ErrorView title={t('The book did not load')} message={error} onRetry={() => reload()} />;
  const page = data ?? known;
  if (!page || !client) return null;
  const b: BookDetail = page;
  const waiting = !data;
  const wide = width >= 760;
  const pad = wide ? Math.max(32, (width - 936) / 2) : 20;
  const coverW = b.kind === 'audiobook' ? (wide ? 240 : 180) : wide ? 200 : 150;
  const playingHere = playingBook?.id === b.id;
  const obi = obiFor(b, playingHere);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  function open() {
    // (not all of it here yet: the player loads the rest and starts by itself)
    if (waiting) router.push(openHref(b));
    else if (b.kind === 'audiobook') {
      if (!playingHere) playerActions.play(b, b.progress?.completed ? 0 : undefined);
      router.push(`/book/listen/${b.id}`);
    } else router.push(`/book/read/${b.id}`);
  }

  async function toggleLibrary() {
    const want = !b.in_library;
    if (!want && !(await ask(removalQuestion(b.title, 'book')))) return;
    setData((cur) => (cur ? { ...cur, in_library: want } : cur));
    try {
      await client!.setBookInLibrary(b.id, want);
      say(want ? t('Added to your library.') : t('Removed from your library. Your place is kept.'));
    } catch (e) {
      setData((cur) => (cur ? { ...cur, in_library: !want } : cur));
      say(handleError(e));
    }
  }

  async function setDone(done: boolean) {
    try {
      if (done) await client!.saveBookProgress(b.id, { position: b.progress?.position ?? null, fraction: 1, completed: true });
      else await client!.resetBookProgress(b.id);
      await reload();
      say(done ? t('Marked as finished.') : t('Your place is cleared.'));
    } catch (e) {
      say(handleError(e));
    }
  }

  function bookMenu() {
    const actions: SheetAction[] = [
      b.in_library
        ? { label: t('Remove from my library'), icon: 'close', destructive: true, testID: 'book-remove-library', onPress: () => void toggleLibrary() }
        : { label: t('Add to my library'), icon: 'plus', testID: 'book-add-library', onPress: () => void toggleLibrary() },
    ];
    if (!b.progress?.completed) actions.push({ label: t('Mark as finished'), icon: 'check', testID: 'book-finished', onPress: () => void setDone(true) });
    if (b.progress)
      actions.push({
        label: t('Start over'),
        icon: 'refresh',
        testID: 'book-start-over',
        onPress: async () => {
          if (await ask({ title: t('Start over?'), text: t('Your place in {title} is cleared.', { title: b.title }), ok: t('Start over') })) void setDone(false);
        },
      });
    setMenu(actions);
  }

  const download = (index: number) => {
    const url = client.bookFileUrl(b.id, index, true);
    if (Platform.OS === 'web') globalThis.open?.(url, '_blank');
    else void Linking.openURL(url);
  };

  const series = seriesLine(b);
  const facts = [b.year, b.kind === 'audiobook' ? lengthText(b.duration) : b.pages ? tn('{n} pages', b.pages) : null].filter(Boolean) as string[];
  const chapterNow = playingHere ? playingChapter : b.progress?.position?.time !== undefined ? chapterAt(b.chapters, b.progress.position.time ?? 0) : -1;
  const longText = (b.description ?? '').length > 420;

  const titleBlock = (
    <View className="gap-1.5">
      <Text variant={wide ? 'title-xl' : 'title'} testID="book-title">
        {b.title}
      </Text>
      {b.subtitle ? <Text variant="muted">{b.subtitle}</Text> : null}
      {b.authors.length ? <Text className="font-strong text-base leading-[22px]">{names(b.authors)}</Text> : null}
      {b.narrators.length ? (
        <Text variant="muted" testID="book-narrators">{t('Read by {names}', { names: names(b.narrators) })}</Text>
      ) : null}
      {series ? <Text variant="muted">{series}</Text> : null}
    </View>
  );

  const badges = (
    <View className="flex-row flex-wrap gap-1.5">
      <Badge label={formatLabel(b)} testID="book-format" />
      {facts.map((f) => (
        <Badge key={f} label={f} />
      ))}
      {b.adult ? <Badge variant="adult" label="18+" /> : null}
    </View>
  );

  const libraryRow = (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
      <Button testID="book-toggle-library" variant="outline" size="sm" onPress={() => void toggleLibrary()}>
        {b.in_library ? <SealMark size={18} flat className="border-0" /> : <Icon name="plus" size={16} />}
        <Text>{b.in_library ? t('In my library') : t('Add to library')}</Text>
      </Button>
      {b.progress && !b.progress.completed && b.progress.fraction > 0 ? (
        <View className="w-32">
          <Progress value={b.progress.fraction} variant="thin" />
        </View>
      ) : null}
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <View style={{ paddingTop: insets.top }} className="z-10 bg-background">
        <View className="h-14 flex-row items-center gap-3" style={{ paddingHorizontal: wide ? 20 : 12 }}>
          <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="book-back" />
          <View className="flex-1" />
          <IconButton icon="more-vertical" label={t('Book actions')} onPress={bookMenu} variant="outline" testID="book-menu" />
        </View>
      </View>
      <PullToRefresh refreshing={refreshing} onRefresh={() => reload(true)}>
        <ScrollView testID="book-page" contentContainerStyle={{ paddingBottom: insets.bottom + 120 + miniSpace }}>
          <View className={cn('pt-4', wide ? 'flex-row items-end' : 'items-center')} style={{ paddingHorizontal: pad, gap: wide ? 28 : 18 }}>
            <BookCover b={b} style={{ width: coverW }} />
            <View className={cn('min-w-0 gap-3', wide ? 'flex-1 pb-1' : 'w-full')}>
              {titleBlock}
              {badges}
              {libraryRow}
            </View>
          </View>
          {obi ? (
            <Obi
              testID="book-open"
              label={obi.label}
              meta={obi.meta}
              quiet={obi.quiet}
              icon={b.kind === 'audiobook' ? 'headphones' : 'book'}
              flush
              className="mt-7"
              style={{ paddingHorizontal: pad }}
              onPress={open}
            />
          ) : (
            <Text variant="muted" className="mt-6" style={{ paddingHorizontal: pad }}>{t("ManhuaReader can't open this format. Download it below for another app.")}</Text>
          )}
          <View style={{ paddingHorizontal: pad }} className="gap-8 pt-8">
            {b.description ? (
              <View className="gap-2">
                <CaptionBox>{t('series::About')}</CaptionBox>
                <Text testID="book-description" numberOfLines={more || !longText ? undefined : 7}>
                  {b.description}
                </Text>
                {longText ? <Button variant="link" title={more ? t('Less') : t('More')} onPress={() => setMore(!more)} /> : null}
              </View>
            ) : null}

            {b.kind === 'audiobook' && b.chapters.length > 1 ? (
              <View className="gap-1" testID="book-chapters">
                <CaptionBox>{tn('{n} chapters', b.chapters.length)}</CaptionBox>
                {b.chapters.map((ch, i) => (
                  <Pressable
                    key={`${i}-${ch.start}`}
                    testID={`book-chapter-${i}`}
                    onPress={() => {
                      playerActions.play(b, ch.start);
                      router.push(`/book/listen/${b.id}`);
                    }}
                    className="flex-row items-center gap-3 border-b-hairline border-border py-3 active:bg-accent">
                    <Text variant="nombre" className="w-8 text-muted-foreground">
                      {i + 1}
                    </Text>
                    <Text numberOfLines={1} className={cn('flex-1 font-sans text-sm', i === chapterNow && 'font-strong text-seal')}>
                      {ch.title}
                    </Text>
                    <Text variant="caption" className="tabular-nums text-muted-foreground">
                      {clock(ch.start)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {b.other_formats.length ? (
              <View className="gap-3">
                <CaptionBox>{b.kind === 'audiobook' ? t('Also as a book') : t('Also as an audiobook')}</CaptionBox>
                <Strip>
                  {b.other_formats.map((o) => (
                    <BookTile key={o.id} b={o} width={120} />
                  ))}
                </Strip>
              </View>
            ) : null}

            {b.comics?.length ? (
              <View className="gap-3" testID="also-comic">
                <CaptionBox>{t('Also as a comic')}</CaptionBox>
                <Strip>
                  {b.comics.map((s) => (
                    <SeriesTile key={s.id} s={s} width={120} mark stamp={!!s.in_library} />
                  ))}
                </Strip>
              </View>
            ) : null}

            {b.series_books.length ? (
              <View className="gap-3">
                <CaptionBox>{t('More of {series}', { series: b.series })}</CaptionBox>
                <Strip>
                  {b.series_books.map((o) => (
                    <BookTile key={o.id} b={o} width={120} />
                  ))}
                </Strip>
              </View>
            ) : null}

            {waiting ? (
              <View className="gap-3">
                <Skeleton className="h-24" />
                <Skeleton className="h-10" />
              </View>
            ) : null}

            <View className={cn('gap-1', waiting && 'hidden')}>
              <CaptionBox>{t('Files')}</CaptionBox>
              {b.files.slice(0, 40).map((f) => (
                <Pressable
                  key={f.index}
                  testID={`book-file-${f.index}`}
                  onPress={() => download(f.index)}
                  className="flex-row items-center gap-3 border-b-hairline border-border py-3 active:bg-accent">
                  <Icon name="download" size={16} className="text-muted-foreground" />
                  <Text numberOfLines={1} className="flex-1 font-sans text-sm">
                    {f.name}
                  </Text>
                  <Text variant="caption" className="text-muted-foreground">
                    {f.format.toUpperCase()}, {size(f.size)}
                  </Text>
                </Pressable>
              ))}
              {b.files.length > 40 ? <Text variant="muted">{t('and {n} more', { n: b.files.length - 40 })}</Text> : null}
            </View>

            {[b.publisher, b.language, b.isbn, b.published].some(Boolean) || (account?.role === 'admin' && b.folder) ? (
              <View className="gap-1.5">
                <CaptionBox>{t('Details')}</CaptionBox>
                {b.publisher ? <Text variant="ui">{t('Publisher: {publisher}', { publisher: b.publisher })}</Text> : null}
                {b.published ? <Text variant="ui">{t('Published: {published}', { published: b.published })}</Text> : null}
                {b.language ? <Text variant="ui">{t('Language: {language}', { language: b.language })}</Text> : null}
                {b.isbn ? <Text variant="ui">{t('ISBN: {isbn}', { isbn: b.isbn })}</Text> : null}
                {account?.role === 'admin' && b.folder ? <Text variant="muted">{t('Folder: {folder}', { folder: b.folder })}</Text> : null}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </PullToRefresh>
      <Sheet title={b.title} actions={menu} onClose={() => setMenu(null)} />
      {dialog}
      {toast ? (
        <View pointerEvents="none" className="absolute inset-x-0 items-center" style={{ bottom: insets.bottom + 24 }}>
          <Balloon toast tail="none" testID="book-toast">
            {toast}
          </Balloon>
        </View>
      ) : null}
    </View>
  );
}
