/**
 * An audiobook's text to read along while it plays (1.16.0), like the lyrics of a song: the chapter being
 * read, the line it has reached marked and kept in view, and a tap on a line to hear it from there.
 *
 * The text is the same book's EPUB from the library, laid along the audiobook's clock by the server
 * (server/booktext.ts). Nothing listens to the audio, so the marked line is an estimate: right at the
 * start of a chapter, perhaps a few paragraphs off in the middle of a long one. Without that ebook there
 * is no text, and the panel says what would bring it.
 *
 * One chapter is drawn at a time (the server cuts very long ones), so the list is short enough to know
 * where every line is. Scrolling by hand stops the following; the button under the text takes it up again.
 */
import { router } from 'expo-router';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native';

import type { BookDetail, TextLine, TextSection } from '../model/types';
import { lineAt, sectionAt } from '../model/books';
import { useMe } from '@/shared/session/me';
import { useApi } from '@/shared/api/useApi';
import { cn } from '@/shared/lib/utils';

import { Empty } from '@/shared/ui/organisms/states';
import { Button } from '@/shared/ui/molecules/button';
import { Loader } from '@/shared/ui/atoms/loader';
import { Text } from '@/shared/ui/atoms/text';
import { t } from '@/shared/i18n/i18n';

/** How far down the panel the line being read is kept (a share of its height). */
const KEEP_AT = 0.3;

const Line = memo(function Line({
  index,
  line,
  active,
  onPress,
  onPlace,
}: {
  index: number;
  line: TextLine;
  active: boolean;
  onPress: (index: number) => void;
  onPlace: (index: number, y: number) => void;
}) {
  return (
    <Pressable
      testID={`text-line-${index}`}
      aria-current={active ? 'true' : undefined}
      accessibilityHint={t('Plays from here')}
      onLayout={(e) => onPlace(index, e.nativeEvent.layout.y)}
      onPress={() => onPress(index)}
      className={cn('rounded-md py-1.5 pl-4 pr-2', active && 'bg-accent', Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }))}>
      {active ? <View pointerEvents="none" className="absolute bottom-2 left-1 top-2 w-[3px] rounded-full bg-seal" /> : null}
      <Text
        className={cn(
          line.heading ? 'font-heading text-xl leading-7' : 'font-body text-[17px] leading-[27px]',
          active ? 'text-foreground' : 'text-foreground/75',
        )}>
        {line.text}
      </Text>
    </Pressable>
  );
});

const SectionText = memo(function SectionText({ section, active, onSeek }: { section: TextSection; active: number; onSeek: (time: number) => void }) {
  const scroll = useRef<ScrollViewInstance>(null);
  /** Where each line starts in the list, as it is laid out. */
  const ys = useRef<number[]>([]);
  const height = useRef(0);
  /** The list has been put on the line being read once (without moving there in sight). */
  const placed = useRef(false);
  const now = useRef(active);
  const [follow, setFollow] = useState(true);

  const go = useCallback((index: number, animated: boolean) => {
    const y = ys.current[index];
    if (y === undefined || !height.current) return false;
    scroll.current?.scrollTo({ y: Math.max(0, y - height.current * KEEP_AT), animated });
    return true;
  }, []);

  // the line being read moved on: keep it in view
  useEffect(() => {
    now.current = active;
    if (follow && placed.current) go(active, true);
  }, [active, follow, go]);

  const place = useCallback(() => {
    if (!placed.current) placed.current = go(now.current, false);
  }, [go]);

  const onPlace = useCallback(
    (index: number, y: number) => {
      ys.current[index] = y;
      if (index === now.current) place();
    },
    [place],
  );

  const onPress = useCallback(
    (index: number) => {
      onSeek(section.lines[index].start);
      setFollow(true);
    },
    [onSeek, section],
  );

  // The browser scrolls without telling who did it: a wheel, a finger or the scrollbar is the reader.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = (scroll.current as unknown as { getScrollableNode?: () => HTMLElement } | null)?.getScrollableNode?.();
    if (!node?.addEventListener) return;
    const took = () => setFollow(false);
    const bar = (e: Event) => {
      if (e.target === node) took();
    };
    node.addEventListener('wheel', took, { passive: true });
    node.addEventListener('touchmove', took, { passive: true });
    node.addEventListener('mousedown', bar);
    return () => {
      node.removeEventListener('wheel', took);
      node.removeEventListener('touchmove', took);
      node.removeEventListener('mousedown', bar);
    };
  }, []);

  // the ebook's own heading opens most chapters; the contents' name stands in where it has none
  const title = section.title && !section.lines[0]?.heading ? section.title : null;
  return (
    <View className="flex-1">
      <ScrollView
        ref={scroll}
        testID="text-scroll"
        onLayout={(e) => {
          height.current = e.nativeEvent.layout.height;
          place();
        }}
        onScrollBeginDrag={() => setFollow(false)}
        scrollEventThrottle={64}
        contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 12, paddingBottom: 140 }}>
        <Text variant="caption" className="px-4 pb-3 text-muted-foreground" testID="text-note">{t('From the ebook. The marked line is an estimate.')}</Text>
        {title ? (
          <Text className="px-4 pb-2 font-heading text-xl leading-7" testID="text-title">
            {title}
          </Text>
        ) : null}
        {section.lines.map((l, i) => (
          <Line key={i} index={i} line={l} active={i === active} onPress={onPress} onPlace={onPlace} />
        ))}
      </ScrollView>
      {!follow ? (
        <View pointerEvents="box-none" className="absolute inset-x-0 bottom-3 items-center">
          <Button
            testID="text-follow"
            size="sm"
            icon="play"
            title={t('Back to the line being read')}
            onPress={() => {
              setFollow(true);
              go(now.current, true);
            }}
          />
        </View>
      ) : null}
    </View>
  );
});

export function BookText({ book, position, onSeek }: { book: BookDetail; position: number; onSeek: (time: number) => void }) {
  const { me } = useMe();
  const { data, error, loading, reload } = useApi(`book-text-${book.id}`, (cl) => cl.bookText(book.id));

  if (loading)
    return (
      <View className="flex-1 items-center justify-center gap-3 p-6" testID="text-loading">
        <Loader label={t('Looking for the text')} />
        <Text variant="muted">{t('Looking for the text')}</Text>
      </View>
    );
  if (error && !data)
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} testID="text-error">
        <Empty symbol="vein" stock="sakura" title={t('The text did not load')} text={error}>
          <Button title={t('Try again')} icon="refresh" onPress={() => void reload()} />
        </Empty>
      </ScrollView>
    );
  if (!data?.sections.length)
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} testID="text-none">
        <Empty title={t('No text for this audiobook yet')} text={t('The text comes from the same book as an ebook. It shows here once its EPUB is in the library.')}>
          {me?.chaptarr ? (
            <Button
              testID="text-ask"
              variant="outline"
              icon="plus"
              title={t('Ask for the ebook')}
              onPress={() => router.push({ pathname: '/requests', params: { q: book.title, kind: 'ebook' } })}
            />
          ) : null}
        </Empty>
      </ScrollView>
    );
  const at = sectionAt(data.sections, position);
  if (at < 0)
    return (
      <View className="flex-1 items-center justify-center gap-1 p-6" testID="text-gap">
        <Text variant="subheading" className="text-center">{t('No text for this part')}</Text>
        <Text variant="muted" className="text-center">{t('It is not in the ebook. The text goes on when the book does.')}</Text>
      </View>
    );
  const section = data.sections[at];
  return <SectionText key={at} section={section} active={lineAt(section.lines, position)} onSeek={onSeek} />;
}
