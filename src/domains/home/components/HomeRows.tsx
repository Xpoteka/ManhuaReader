/**
 * Home's rows (1.8.0). ContinueRow: the Bookmark for what was open last, then everything else in progress as
 * small cards two to a column, all in one row that scrolls sideways. CoverRow: a heading, See more and covers
 * of any width (manhua, ebooks, square audiobooks); phones scroll it, wide screens show what fits.
 */
import { useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import { BookBookmark, BookContinueCard } from '@/domains/books/components/BookTile';
import { SectionTitle } from '@/shared/ui/organisms/PageHeader';
import { Bookmark, ContinueCard, placeIn } from '@/domains/series/components/SeriesCard';
import { Button, buttonTextVariants } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { pairs, type OpenItem } from '../model/home';
import { t } from '@/shared/i18n/i18n';

const GAP = 12;
const STACK_GAP = 10;

/** The right of a row heading: a short line (wide screens) and See more. */
function More({ note, wide, onMore, testID }: { note?: string; wide: boolean; onMore: () => void; testID: string }) {
  return (
    <View className="flex-row items-center gap-3">
      {note && wide ? (
        <Text variant="caption" className="text-muted-foreground">
          {note}
        </Text>
      ) : null}
      <Button variant="link" size="sm" title={t('See more')} onPress={onMore} testID={`${testID}-more`} />
    </View>
  );
}

/** Back and forth buttons for a row that scrolls, on wide screens where a mouse can't swipe. */
function Arrows({ onPage, atStart, atEnd, testID }: { onPage: (dir: 1 | -1) => void; atStart: boolean; atEnd: boolean; testID: string }) {
  const arrow = (dir: 1 | -1) => (
    <Button
      variant="outline"
      size="icon"
      className="h-8 w-8"
      accessibilityLabel={dir < 0 ? t('Back') : t('Forward')}
      disabled={dir < 0 ? atStart : atEnd}
      onPress={() => onPage(dir)}
      testID={`${testID}-${dir < 0 ? 'back' : 'forward'}`}>
      <View style={dir < 0 ? { transform: [{ rotate: '180deg' }] } : undefined}>
        <Icon name="chevron" size={16} className={buttonTextVariants({ variant: 'outline' })} />
      </View>
    </Button>
  );
  return (
    <View className="flex-row items-center gap-1.5">
      {arrow(-1)}
      {arrow(1)}
    </View>
  );
}

/**
 * Continue: the Bookmark (`art` is the hero series' banner), then the other open series and books two to a
 * column, each card half the Bookmark's height, so a phone sees the Bookmark and the edge of what follows.
 */
export function ContinueRow({ items, art, wide, pad, width }: { items: OpenItem[]; art: string | null; wide: boolean; pad: number; width: number }) {
  const [heroH, setHeroH] = useState(0);
  // where the row is, for the arrows on wide screens
  const scroller = useRef<ScrollViewInstance>(null);
  const x = useRef(0);
  const [box, setBox] = useState({ view: 0, content: 0, x: 0 });
  const page = (dir: 1 | -1) => scroller.current?.scrollTo({ x: Math.max(0, x.current + dir * Math.max(200, box.view - 120)), animated: true });
  const [hero, ...rest] = items;
  if (!hero) return null;
  const columns = pairs(rest);
  const inner = width - pad * 2;
  // a phone keeps 40px of the next column in sight, so the row shows that it goes on
  const heroW = wide ? 440 : columns.length ? Math.min(inner - 40, 520) : Math.min(inner, 560);
  const colW = wide ? 300 : Math.min(290, Math.round(width * 0.74));
  const cardH = heroH ? (heroH - STACK_GAP) / 2 : 0;
  // the cover fills the card's height, within reason
  const coverW = cardH ? Math.max(40, Math.min(wide ? 72 : 60, Math.floor(((cardH - 22) * 2) / 3))) : 56;
  const snaps = [0, ...columns.map((_, i) => heroW + GAP + i * (colW + GAP))];

  const heroNode =
    hero.kind === 'series' ? (
      <Bookmark
        testID="bookmark"
        s={hero.s}
        art={art}
        label={hero.s.next ? (placeIn(hero.s.next) ? t('Continue {label}', { label: hero.s.next.label }) : t('Read {label}', { label: hero.s.next.label })) : t('All chapters')}
        meta={placeIn(hero.s.next) ?? undefined}
        href={hero.s.next ? `/read/${hero.s.next.id}` : `/series/${hero.s.id}`}
      />
    ) : (
      <BookBookmark testID="bookmark" b={hero.b} />
    );

  return (
    <View className="gap-2" testID="continue">
      <SectionTitle
        title={t('Continue reading')}
        right={
          wide && box.content > box.view + 4 ? (
            <Arrows testID="continue" atStart={box.x <= 4} atEnd={box.x + box.view >= box.content - 4} onPage={page} />
          ) : undefined
        }
      />
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -pad }}
        contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 8, paddingBottom: 2, gap: GAP, alignItems: 'flex-start' }}
        snapToOffsets={wide ? undefined : snaps}
        decelerationRate="fast"
        scrollEventThrottle={32}
        onLayout={(e) => {
          const view = e.nativeEvent.layout.width;
          setBox((b) => ({ ...b, view }));
        }}
        onContentSizeChange={(content) => setBox((b) => ({ ...b, content }))}
        onScroll={(e) => {
          const at = e.nativeEvent.contentOffset.x;
          x.current = at;
          setBox((b) => (Math.abs(b.x - at) > 2 ? { ...b, x: at } : b));
        }}>
        <View style={{ width: heroW }} onLayout={(e) => setHeroH(Math.round(e.nativeEvent.layout.height))}>
          {heroNode}
        </View>
        {columns.map((col) => (
          <View key={col.map(key).join('-')} style={{ width: colW, gap: STACK_GAP }} testID="continue-column">
            {col.map((it) => {
              const style = cardH ? { height: cardH } : undefined;
              return it.kind === 'series' ? (
                <ContinueCard key={key(it)} s={it.s} coverWidth={coverW} style={style} />
              ) : (
                <BookContinueCard key={key(it)} b={it.b} coverWidth={coverW} style={style} />
              );
            })}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const key = (it: OpenItem) => (it.kind === 'series' ? `s${it.s.id}` : `b${it.b.id}`);

export type Tile = { key: string; width: number; node: ReactNode };

/**
 * A row of covers with "See more" at the right. Tiles may differ in width (a square audiobook is wider than a
 * 2:3 cover of the same height). Phones scroll it sideways; wide screens show the tiles that fit on one line.
 */
export function CoverRow({
  title,
  note,
  tiles,
  wide,
  pad,
  onMore,
  testID,
}: {
  title: string;
  note?: string;
  tiles: Tile[];
  wide: boolean;
  pad: number;
  onMore: () => void;
  testID: string;
}) {
  const [w, setW] = useState(0);
  if (!tiles.length) return null;
  let shown = tiles;
  if (wide) {
    let used = -GAP;
    shown = [];
    for (const t of tiles) {
      if (used + GAP + t.width > w && shown.length) break;
      used += GAP + t.width;
      shown.push(t);
    }
  }
  return (
    <View className="gap-2" testID={testID}>
      <SectionTitle title={title} right={<More note={note} wide={wide} onMore={onMore} testID={testID} />} />
      {wide ? (
        <View className="flex-row items-start pt-2" style={{ gap: GAP }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {w ? shown.map((t) => <View key={t.key}>{t.node}</View>) : null}
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -pad }}
          contentContainerStyle={{ gap: GAP, paddingHorizontal: pad, paddingTop: 8, alignItems: 'flex-start' }}>
          {tiles.map((t) => (
            <View key={t.key}>{t.node}</View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
