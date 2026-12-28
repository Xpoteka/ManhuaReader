/**
 * The audiobook player (1.6.0): the cover, the chapter playing, a seek bar over the whole book (or the
 * chapter), play and pause, skip back and forward, previous and next chapter, speed, the sleep timer and
 * the chapter list. Playing goes on when the page closes: the MiniPlayer keeps it at hand.
 *
 * Text (1.16.0) shows the book's text to read along (BookText): on a phone it takes the cover's place,
 * with the book in one line above it and the controls below; on a wide screen it stands beside the player.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookText } from '@/domains/books/components/BookText';
import { BookCover } from '@/domains/books/components/BookTile';
import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { names } from '@/domains/books/model/books';
import { WIDE_SCREEN } from '@/shared/lib/screen';
import { clock, usePlayer } from '@/domains/books/hooks/player';
import { usePlayerActions } from '@/domains/books/hooks/playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { bookFromCard, knownBook } from '@/domains/series/services/known';
import { useSession } from '@/shared/session/session';
import { useApi } from '@/shared/api/useApi';
import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

const RATES = [0.8, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2];
const SLEEP = [10, 15, 30, 45, 60, 90];

/** A bar to drag or tap: 0..1. Drag updates run on shared values without React re-renders per touch move. */
function SeekBar({ value, onSeek, testID }: { value: number; onSeek: (fraction: number) => void; testID?: string }) {
  const c = useColors();
  const width = useSharedValue(1);
  const dragging = useSharedValue(false);
  const progress = useSharedValue(value);
  useEffect(() => {
    if (!dragging.get()) progress.set(value);
  }, [value, dragging, progress]);
  const at = (x: number) => Math.max(0, Math.min(1, x / Math.max(1, width.get())));
  const fillStyle = useAnimatedStyle(() => ({ width: `${progress.get() * 100}%` }));
  const thumbStyle = useAnimatedStyle(() => ({ left: Math.max(0, progress.get() * width.get() - 8) }));
  return (
    <View
      testID={testID}
      onLayout={(e: LayoutChangeEvent) => width.set(e.nativeEvent.layout.width || 1)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        dragging.set(true);
        progress.set(at(e.nativeEvent.locationX));
      }}
      onResponderMove={(e) => progress.set(at(e.nativeEvent.locationX))}
      onResponderRelease={(e) => {
        const next = at(e.nativeEvent.locationX);
        progress.set(next);
        dragging.set(false);
        onSeek(next);
      }}
      onResponderTerminate={() => {
        dragging.set(false);
        progress.set(value);
      }}
      role="slider"
      aria-valuenow={Math.round(value * 100)}
      className="h-8 justify-center">
      <View pointerEvents="none" className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <Animated.View style={[{ height: '100%', borderRadius: 999, backgroundColor: c.seal }, fillStyle]} />
      </View>
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: c.keyline, backgroundColor: c.seal }, thumbStyle]}
      />
    </View>
  );
}

export default function Listen() {
  useLanguageStamp(); // its texts follow the language
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookId = Number(id);
  const player = usePlayer();
  const actions = usePlayerActions();
  const { prefs, update } = usePrefs();
  const { client } = useSession();
  const { data, error, loading, checked } = useApi(`book-${bookId}`, (cl) => cl.book(bookId));
  // until it is here: the player with the cover and title the list knew (1.46.0)
  const known = useMemo(() => {
    const card = data ? null : knownBook(client, bookId);
    return card ? bookFromCard(card) : null;
  }, [data, client, bookId]);
  const [sheet, setSheet] = useState<'chapters' | 'speed' | 'sleep' | null>(null);
  const [mode, setMode] = useState<'chapter' | 'book'>('chapter');
  const started = useRef(false);
  const liveSeek = useRef<{ here: boolean; book: typeof data }>({ here: false, book: null });
  useEffect(() => {
    liveSeek.current = { here: player.book?.id === (data?.id ?? -1), book: player.book?.id === data?.id ? player.book : data };
  });
  const seekTo = useCallback(
    (time: number) => {
      const { here: isHere, book: currentBook } = liveSeek.current;
      if (isHere) actions.seek(time);
      else if (currentBook) actions.play(currentBook, time);
    },
    [actions],
  );
  // the sleep timer's minutes left, counted down while it runs
  const [now, setNow] = useState(() => Date.now());
  const until = player.sleep.until;
  useEffect(() => {
    if (!until) return;
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [until]);

  // opened straight from a link: start this book (at the account's place)
  useEffect(() => {
    // (not from what the device kept: another device may have listened on since)
    if (data && checked && !started.current && player.book?.id !== data.id) {
      started.current = true;
      player.play(data);
    }
  }, [data, checked, player]);

  if (loading && !known) return <Loading label={t('Opening the audiobook')} />;
  if (error && !data) return <ErrorView title={t('The audiobook did not load')} message={error} onRetry={() => router.back()} />;
  const page = data ?? known;
  if (!page) return null;
  const waiting = !data;
  const b = player.book?.id === page.id ? player.book : page;
  const back = () => (router.canGoBack() ? router.back() : router.replace(`/book/${b.id}`));
  const here = player.book?.id === b.id;
  const pos = here ? player.position : (b.progress?.position?.time ?? 0);
  const total = here ? player.total : b.duration;
  const ch = here ? player.chapter : -1;
  const chapter = ch >= 0 ? b.chapters[ch] : null;
  const chStart = chapter?.start ?? 0;
  const chEnd = ch >= 0 && b.chapters[ch + 1] ? b.chapters[ch + 1].start : total;
  const useChapter = mode === 'chapter' && chapter && chEnd;
  const barFrom = useChapter ? chStart : 0;
  const barTo = useChapter ? chEnd! : (total ?? 0);
  const barValue = barTo > barFrom ? (pos - barFrom) / (barTo - barFrom) : 0;
  const coverW = Math.min(width - 80, height * 0.38, 360);
  const sleepText = player.sleep.chapterEnd
    ? t('End of chapter')
    : player.sleep.until
      ? t('{m} min', { m: Math.max(1, Math.round((player.sleep.until - now) / 60000)) })
      : t('Sleep');
  const skip = prefs.skipSeconds || 30;

  const text = prefs.playerText;
  const wide = width >= WIDE_SCREEN;
  const byline = [names(b.authors), b.narrators.length ? t('read by {names}', { names: names(b.narrators) }) : null].filter(Boolean).join(', ');

  const controls = (
    <>
      <View className="w-full max-w-[560px] gap-1">
        <SeekBar testID="player-seek" value={Math.max(0, Math.min(1, barValue))} onSeek={(f) => player.seek(barFrom + f * (barTo - barFrom))} />
        <View className="flex-row justify-between">
          <Text variant="caption" className="tabular-nums text-muted-foreground" testID="player-time">
            {clock(pos - barFrom)}
          </Text>
          <Pressable onPress={() => setMode(mode === 'chapter' ? 'book' : 'chapter')} testID="player-mode" disabled={!chapter}>
            <Text variant="caption" className="text-muted-foreground">
              {useChapter ? t('This chapter') : t('Whole book')}
            </Text>
          </Pressable>
          <Text variant="caption" className="tabular-nums text-muted-foreground" testID="player-left">
            -{clock(Math.max(0, barTo - pos))}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center gap-4">
        <IconButton
          icon="skip-back"
          label={t('Previous chapter')}
          testID="player-prev"
          disabled={ch <= 0 && pos - chStart < 3}
          onPress={() => player.seek(pos - chStart > 3 || ch <= 0 ? chStart : b.chapters[ch - 1].start)}
        />
        <Pressable
          onPress={() => player.skip(-skip)}
          testID="player-back30"
          accessibilityLabel={tn('Back {n} seconds', skip)}
          className="h-12 w-12 items-center justify-center rounded-full active:bg-accent">
          <Text variant="ui-strong">-{skip}</Text>
        </Pressable>
        <Pressable
          testID="player-toggle"
          disabled={waiting && !here}
          onPress={() => (here ? player.toggle() : player.play(b))}
          accessibilityLabel={here && player.playing ? t('Pause') : t('Play')}
          className="h-[72px] w-[72px] items-center justify-center rounded-full bg-seal active:opacity-85">
          <Icon name={here && player.playing ? 'pause' : 'play'} size={32} className="text-seal-foreground" />
        </Pressable>
        <Pressable
          onPress={() => player.skip(skip)}
          testID="player-fwd30"
          accessibilityLabel={tn('Forward {n} seconds', skip)}
          className="h-12 w-12 items-center justify-center rounded-full active:bg-accent">
          <Text variant="ui-strong">+{skip}</Text>
        </Pressable>
        <IconButton
          icon="skip-forward"
          label={t('Next chapter')}
          testID="player-next"
          disabled={ch < 0 || ch >= b.chapters.length - 1}
          onPress={() => player.seek(b.chapters[ch + 1].start)}
        />
      </View>
      <View className="flex-row flex-wrap justify-center gap-3">
        <Button variant="outline" size="sm" testID="player-speed" onPress={() => setSheet('speed')}>
          <Icon name="clock" size={16} />
          <Text>{`${player.rate}×`}</Text>
        </Button>
        <Button
          variant={player.sleep.until || player.sleep.chapterEnd ? 'default' : 'outline'}
          size="sm"
          testID="player-sleep"
          onPress={() => setSheet('sleep')}>
          <Icon name="moon" size={16} className={player.sleep.until || player.sleep.chapterEnd ? 'text-primary-foreground' : undefined} />
          <Text>{sleepText}</Text>
        </Button>
        <Button
          variant={text ? 'default' : 'outline'}
          size="sm"
          testID="player-text"
          aria-pressed={text}
          accessibilityLabel={text ? t('Hide the text') : t('Show the text')}
          onPress={() => update({ playerText: !text })}>
          <Icon name="text" size={16} className={text ? 'text-primary-foreground' : undefined} />
          <Text>{t('Text')}</Text>
        </Button>
      </View>
      {player.error && here ? (
        <Text variant="ui" className="text-destructive">
          {player.error}
        </Text>
      ) : null}
    </>
  );

  /** The player as it always was: the cover, the book, the chapter, the controls. */
  const full = (
    <ScrollView className="flex-1" contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 24, paddingBottom: insets.bottom + 24, gap: 20 }}>
      <BookCover b={b} style={{ width: text && wide ? Math.min(coverW, width / 2 - 96) : coverW }} />
      <View className="w-full max-w-[560px] items-center gap-1">
        <Text variant="heading" className="text-center" numberOfLines={2} testID="player-title">
          {b.title}
        </Text>
        <Text variant="muted" className="text-center" numberOfLines={1}>
          {byline}
        </Text>
        {chapter ? (
          <Text variant="ui-strong" className="mt-1 text-center text-seal" numberOfLines={1} testID="player-chapter">
            {chapter.title}
          </Text>
        ) : null}
      </View>
      {controls}
    </ScrollView>
  );

  const panel = waiting && !here ? <Loading label={t('Opening the audiobook')} /> : <BookText book={b} position={pos} onSeek={seekTo} />;

  return (
    <View className="flex-1 bg-background" testID="player">
      <View style={{ paddingTop: insets.top }}>
        <View className="h-14 flex-row items-center gap-3 px-3">
          <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="player-back" />
          <View className="flex-1" />
          {b.chapters.length > 1 ? (
            <IconButton icon="rows" label={t('Chapters')} onPress={() => setSheet('chapters')} variant="outline" testID="player-chapters" />
          ) : null}
        </View>
      </View>
      {!text ? (
        full
      ) : wide ? (
        <View className="flex-1 flex-row">
          {full}
          <View className="flex-1 pr-6" style={{ paddingBottom: insets.bottom + 24 }}>
            <View className="mx-auto w-full max-w-[640px] flex-1 overflow-hidden rounded-xl border-rule border-keyline bg-card" testID="player-text-panel">
              {panel}
            </View>
          </View>
        </View>
      ) : (
        <>
          <View className="flex-row items-center gap-3 px-4 pb-2">
            <BookCover b={b} small style={{ width: 44 }} />
            <View className="min-w-0 flex-1">
              <Text variant="ui-strong" numberOfLines={1} testID="player-title">
                {b.title}
              </Text>
              <Text variant="caption" numberOfLines={1} className={chapter ? 'font-strong text-seal' : 'text-muted-foreground'} testID="player-chapter">
                {chapter ? chapter.title : byline}
              </Text>
            </View>
          </View>
          <View className="flex-1 border-y-hairline border-border" testID="player-text-panel">
            {panel}
          </View>
          <View className="items-center gap-3 px-6 pt-2" style={{ paddingBottom: insets.bottom + 16 }}>
            {controls}
          </View>
        </>
      )}
      <SheetFrame visible={sheet === 'chapters'} onClose={() => setSheet(null)} testID="chapters-sheet">
        <Text variant="subheading" className="px-5 pb-2 pt-4">{t('Chapters')}</Text>
        <SheetScroll style={{ maxHeight: 480 }} contentContainerStyle={{ paddingBottom: 16 }}>
          {b.chapters.map((c, i) => (
            <Pressable
              key={`${i}-${c.start}`}
              testID={`player-chapter-${i}`}
              onPress={() => {
                if (here) player.seek(c.start);
                else player.play(b, c.start);
                setSheet(null);
              }}
              className="flex-row items-center gap-3 border-b-hairline border-border px-5 py-3 active:bg-accent">
              <Text numberOfLines={1} className={cn('flex-1 font-sans text-sm', i === ch && 'font-strong text-seal')}>
                {c.title}
              </Text>
              <Text variant="caption" className="tabular-nums text-muted-foreground">
                {clock(c.start)}
              </Text>
            </Pressable>
          ))}
        </SheetScroll>
      </SheetFrame>
      <SheetFrame visible={sheet === 'speed'} onClose={() => setSheet(null)} testID="speed-sheet">
        <View className="gap-4 p-5">
          <Text variant="subheading">{t('Speed')}</Text>
          <View className="flex-row flex-wrap gap-2">
            {RATES.map((r) => (
              <Button
                key={r}
                testID={`speed-${r}`}
                variant={player.rate === r ? 'default' : 'outline'}
                size="sm"
                title={`${r}×`}
                onPress={() => {
                  player.setRate(r);
                  setSheet(null);
                }}
              />
            ))}
          </View>
          <Text variant="subheading">{t('Skip buttons')}</Text>
          <View className="flex-row flex-wrap gap-2">
            {[10, 15, 30, 60].map((s) => (
              <Button key={s} variant={skip === s ? 'default' : 'outline'} size="sm" title={tn('{n} seconds', s)} onPress={() => update({ skipSeconds: s })} />
            ))}
          </View>
        </View>
      </SheetFrame>
      <SheetFrame visible={sheet === 'sleep'} onClose={() => setSheet(null)} testID="sleep-sheet">
        <View className="gap-4 p-5">
          <Text variant="subheading">{t('Sleep timer')}</Text>
          <View className="flex-row flex-wrap gap-2">
            {SLEEP.map((m) => (
              <Button
                key={m}
                testID={`sleep-${m}`}
                variant="outline"
                size="sm"
                title={t('{m} min', { m })}
                onPress={() => {
                  player.setSleep(m);
                  setSheet(null);
                }}
              />
            ))}
            {b.chapters.length > 1 ? (
              <Button
                testID="sleep-chapter"
                variant="outline"
                size="sm"
                title={t('End of chapter')}
                onPress={() => {
                  player.setSleep('chapter');
                  setSheet(null);
                }}
              />
            ) : null}
          </View>
          {player.sleep.until || player.sleep.chapterEnd ? (
            <Button
              testID="sleep-off"
              variant="ghost"
              title={t('Turn the timer off')}
              onPress={() => {
                player.setSleep(null);
                setSheet(null);
              }}
            />
          ) : null}
        </View>
      </SheetFrame>
    </View>
  );
}
