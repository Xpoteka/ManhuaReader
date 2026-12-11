/**
 * A book or audiobook (1.6.0): the cover, who wrote (and reads) it, its series, the Obi that opens it where
 * the reader left off, My library, what it is about, an audiobook's chapters, the same book in the other
 * form, the rest of its series here, and its files to download.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookCover, BookTile } from '@/components/books/BookTile';
import { PullToRefresh } from '@/components/PullToRefresh';
import { Strip } from '@/components/SeriesCard';
import { Sheet, type SheetAction, useConfirm } from '@/components/Sheet';
import { ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Balloon, useToast } from '@/components/ui/balloon';
import { Button, IconButton } from '@/components/ui/button';
import { CaptionBox } from '@/components/ui/caption-box';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/misc';
import { Obi } from '@/components/ui/obi';
import { SealMark } from '@/components/ui/seal';
import { Text } from '@/components/ui/text';
import type { BookDetail } from '@/lib/api';
import { formatLabel, names, seriesLine } from '@/lib/books';
import { chapterAt, clock, lengthText, usePlayer } from '@/lib/player';
import { useMiniPlayerSpace } from '@/lib/playing';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';
import { useCountOpen } from '@/lib/opened';

function size(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

/** What the Obi says: where to pick up, or how to start. */
function obiFor(b: BookDetail, playingHere: boolean): { label: string; meta?: string; quiet?: boolean } | null {
  const p = b.progress;
  if (b.kind === 'audiobook') {
    if (playingHere) return { label: 'Playing now', meta: 'Open the player' };
    if (p?.completed) return { label: 'Finished. Listen again', quiet: true };
    if (p && p.fraction > 0)
      return { label: 'Continue listening', meta: b.duration ? `${lengthText(b.duration * (1 - p.fraction))} left` : `${Math.round(p.fraction * 100)}%` };
    return { label: 'Start listening', meta: lengthText(b.duration) ?? undefined };
  }
  if (!b.format) return null;
  if (p?.completed) return { label: 'Finished. Read again', quiet: true };
  if (p && p.fraction > 0) return { label: 'Continue reading', meta: `${Math.round(p.fraction * 100)}% read` };
  return { label: 'Start reading', meta: b.pages ? `${b.pages} pages` : formatLabel(b) };
}

export default function BookScreen() {
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookId = Number(id);
  const { client, handleError, account } = useSession();
  useCountOpen('book', bookId);
  const player = usePlayer();
  const [toast, say] = useToast();
  const [ask, dialog] = useConfirm();
  const [menu, setMenu] = useState<SheetAction[] | null>(null);
  const [more, setMore] = useState(false);
  const { data, error, loading, refreshing, reload, setData } = useApi(`book-${bookId}`, (cl) => cl.book(bookId));

  if (loading) return <Loading label="Opening the book" />;
  if (error && !data) return <ErrorView title="The book did not load" message={error} onRetry={() => reload()} />;
  if (!data || !client) return null;
  const b = data;
  const wide = width >= 760;
  const pad = wide ? Math.max(32, (width - 936) / 2) : 20;
  const coverW = b.kind === 'audiobook' ? (wide ? 240 : 180) : wide ? 200 : 150;
  const playingHere = player.book?.id === b.id;
  const obi = obiFor(b, playingHere);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  function open() {
    if (b.kind === 'audiobook') {
      if (!playingHere) player.play(b, b.progress?.completed ? 0 : undefined);
      router.push(`/book/listen/${b.id}`);
    } else router.push(`/book/read/${b.id}`);
  }

  async function toggleLibrary() {
    const want = !b.in_library;
    setData((cur) => (cur ? { ...cur, in_library: want } : cur));
    try {
      await client!.setBookInLibrary(b.id, want);
      say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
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
      say(done ? 'Marked as finished.' : 'Your place is cleared.');
    } catch (e) {
      say(handleError(e));
    }
  }

  function bookMenu() {
    const actions: SheetAction[] = [
      b.in_library
        ? { label: 'Remove from my library', icon: 'close', destructive: true, testID: 'book-remove-library', onPress: () => void toggleLibrary() }
        : { label: 'Add to my library', icon: 'plus', testID: 'book-add-library', onPress: () => void toggleLibrary() },
    ];
    if (!b.progress?.completed) actions.push({ label: 'Mark as finished', icon: 'check', testID: 'book-finished', onPress: () => void setDone(true) });
    if (b.progress)
      actions.push({
        label: 'Start over',
        icon: 'refresh',
        testID: 'book-start-over',
        onPress: async () => {
          if (await ask({ title: 'Start over?', text: `Your place in ${b.title} is cleared.`, ok: 'Start over' })) void setDone(false);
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
  const facts = [b.year, b.kind === 'audiobook' ? lengthText(b.duration) : b.pages ? `${b.pages} pages` : null].filter(Boolean) as string[];
  const chapterNow = playingHere ? player.chapter : b.progress?.position?.time !== undefined ? chapterAt(b.chapters, b.progress.position.time ?? 0) : -1;
  const longText = (b.description ?? '').length > 420;

  const titleBlock = (
    <View className="gap-1.5">
      <Text variant={wide ? 'title-xl' : 'title'} testID="book-title">
        {b.title}
      </Text>
      {b.subtitle ? <Text variant="muted">{b.subtitle}</Text> : null}
      {b.authors.length ? <Text className="font-strong text-base leading-[22px]">{names(b.authors)}</Text> : null}
      {b.narrators.length ? (
        <Text variant="muted" testID="book-narrators">
          Read by {names(b.narrators)}
        </Text>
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
        <Text>{b.in_library ? 'In my library' : 'Add to library'}</Text>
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
          <IconButton icon="back" label="Back" onPress={back} variant="outline" testID="book-back" />
          <View className="flex-1" />
          <IconButton icon="more-vertical" label="Book actions" onPress={bookMenu} variant="outline" testID="book-menu" />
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
            <Text variant="muted" className="mt-6" style={{ paddingHorizontal: pad }}>
              ManhuaReader can&apos;t open this format. Download it below for another app.
            </Text>
          )}
          <View style={{ paddingHorizontal: pad }} className="gap-8 pt-8">
            {b.description ? (
              <View className="gap-2">
                <CaptionBox>About</CaptionBox>
                <Text testID="book-description" numberOfLines={more || !longText ? undefined : 7}>
                  {b.description}
                </Text>
                {longText ? <Button variant="link" title={more ? 'Less' : 'More'} onPress={() => setMore(!more)} /> : null}
              </View>
            ) : null}

            {b.kind === 'audiobook' && b.chapters.length > 1 ? (
              <View className="gap-1" testID="book-chapters">
                <CaptionBox>{`${b.chapters.length} chapters`}</CaptionBox>
                {b.chapters.map((ch, i) => (
                  <Pressable
                    key={`${i}-${ch.start}`}
                    testID={`book-chapter-${i}`}
                    onPress={() => {
                      player.play(b, ch.start);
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
                <CaptionBox>{b.kind === 'audiobook' ? 'Also as a book' : 'Also as an audiobook'}</CaptionBox>
                <Strip>
                  {b.other_formats.map((o) => (
                    <BookTile key={o.id} b={o} width={120} />
                  ))}
                </Strip>
              </View>
            ) : null}

            {b.series_books.length ? (
              <View className="gap-3">
                <CaptionBox>{`More of ${b.series}`}</CaptionBox>
                <Strip>
                  {b.series_books.map((o) => (
                    <BookTile key={o.id} b={o} width={120} />
                  ))}
                </Strip>
              </View>
            ) : null}

            <View className="gap-1">
              <CaptionBox>Files</CaptionBox>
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
              {b.files.length > 40 ? <Text variant="muted">{`and ${b.files.length - 40} more`}</Text> : null}
            </View>

            {[b.publisher, b.language, b.isbn, b.published].some(Boolean) || (account?.role === 'admin' && b.folder) ? (
              <View className="gap-1.5">
                <CaptionBox>Details</CaptionBox>
                {b.publisher ? <Text variant="ui">Publisher: {b.publisher}</Text> : null}
                {b.published ? <Text variant="ui">Published: {b.published}</Text> : null}
                {b.language ? <Text variant="ui">Language: {b.language}</Text> : null}
                {b.isbn ? <Text variant="ui">ISBN: {b.isbn}</Text> : null}
                {account?.role === 'admin' && b.folder ? <Text variant="muted">Folder: {b.folder}</Text> : null}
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
