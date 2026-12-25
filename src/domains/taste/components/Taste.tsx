/**
 * Your taste (1.44.0): what the app picked up about the reader, drawn as a comic page. Each genre is a panel
 * as big as it counts for Discover, with screentone in the ones that are from the last two weeks; a tap says
 * which series and books it comes from. Nothing to set, and no totals: the app does not keep score.
 */
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { BookCover } from '@/domains/books/components/BookTile';
import { PersonPicture, usePersonLink } from '@/domains/people/components/People';
import { Cover } from '@/domains/series/components/Cover';
import { t } from '@/shared/i18n/i18n';
import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { DotRow, Tone, ToneRise } from '@/shared/ui/atoms/tone';
import { SectionTitle } from '@/shared/ui/organisms/PageHeader';
import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { Empty } from '@/shared/ui/organisms/states';

import { pageHeight, type Panel, panels, sourceLine } from '../model/taste';
import type { Taste, TastePerson, TasteSource, TasteTrait } from '../model/types';

const COVER = 28;
const PADDING = 10;
/** The biggest mood's dot. */
const DOT = 56;
const MOODS = 5;
const PEOPLE = 3;

export function TasteView({ taste }: { taste: Taste }) {
  const [open, setOpen] = useState<TasteTrait | null>(null);
  const known = taste.likes.length > 0 || taste.against.length > 0;
  return (
    <View className="gap-8" testID="taste">
      {known ? (
        <>
          <View className="gap-4">
            {taste.likes.length ? <TastePage likes={taste.likes} onOpen={setOpen} /> : null}
            {taste.against.length ? <Against traits={taste.against} onOpen={setOpen} /> : null}
          </View>
          {taste.moods.length ? <Moods taste={taste} /> : null}
          {taste.people.length ? <Names people={taste.people.slice(0, PEOPLE)} /> : null}
        </>
      ) : (
        <Empty testID="taste-empty" title={t('Nothing to show yet')} text={t('Read a few chapters or rate a series, and this page fills in.')} />
      )}
      <Origins />
      <TraitSheet trait={open} onClose={() => setOpen(null)} />
    </View>
  );
}

// ------------------------------------------------------------------ the page of panels

function TastePage({ likes, onOpen }: { likes: TasteTrait[]; onOpen: (t: TasteTrait) => void }) {
  const [width, setWidth] = useState(0);
  const height = pageHeight(likes.length);
  const boxes = panels(
    likes.map((l) => l.weight),
    width,
    height,
  );
  return (
    <View className="gap-2.5">
      <View testID="taste-page" style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {boxes.map((box, i) => (
          <TraitPanel key={likes[i].key} trait={likes[i]} box={box} onPress={() => onOpen(likes[i])} />
        ))}
      </View>
      <Legend />
    </View>
  );
}

function TraitPanel({ trait, box, onPress }: { trait: TasteTrait; box: Panel; onPress: () => void }) {
  const c = useColors();
  const label = t(trait.label);
  const inside = box.width - 2 * PADDING;
  // the lettering goes by how much it counts too (a short word must not shout over a stronger, longer one), where it has the room
  const variant =
    trait.weight >= 0.75 && box.height >= 110 && inside >= label.length * 17
      ? 'display'
      : trait.weight >= 0.5 && box.height >= 80 && inside >= label.length * 11
        ? 'big'
        : 'small';
  const covers = box.height >= 104 ? Math.min(3, trait.from.length, Math.floor((inside + 4) / (COVER + 4))) : 0;
  return (
    <Pressable
      testID={`taste-${trait.key}`}
      role="button"
      accessibilityLabel={`${label}, ${trait.recent ? t('Last two weeks') : t('Older')}`}
      onPress={onPress}
      className={cn(
        'absolute justify-between overflow-hidden rounded-md border-rule border-keyline bg-card active:translate-x-px active:translate-y-px',
        Platform.select({ web: 'hover:bg-accent' }),
      )}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height, padding: PADDING - 1.5 }}>
      {trait.recent ? <ToneRise color={c.toneStrong} height={box.height} /> : null}
      <Text
        variant={variant === 'big' ? 'subheading' : 'ui-strong'}
        className={variant === 'display' ? 'font-display text-2xl leading-[34px]' : undefined}
        numberOfLines={box.height >= 60 ? 2 : 1}>
        {label}
      </Text>
      {covers ? (
        <View className="flex-row gap-1 self-end" aria-hidden>
          {trait.from.slice(0, covers).map((s) => (
            <SourceCover key={`${s.domain}${s.id}`} s={s} width={COVER} />
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

function SourceCover({ s, width }: { s: TasteSource; width: number }) {
  if (s.domain === 'book')
    return <BookCover b={{ id: s.id, kind: s.kind ?? 'ebook', title: s.title, authors: [], cover: s.cover }} small even style={{ width }} />;
  return <Cover seriesId={s.id} title={s.title} small style={{ width }} />;
}

function Legend() {
  const c = useColors();
  const key = 'h-4 w-[22px] overflow-hidden rounded-[5px] border-rule border-keyline bg-card';
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1.5">
      <Text variant="caption" className="text-muted-foreground">
        {t('Bigger counts more')}
      </Text>
      <View className="flex-row items-center gap-1.5">
        <View className={key}>
          <Tone level={2} color={c.toneStrong} />
        </View>
        <Text variant="caption" className="text-muted-foreground">
          {t('Last two weeks')}
        </Text>
      </View>
      <View className="flex-row items-center gap-1.5">
        <View className={key} />
        <Text variant="caption" className="text-muted-foreground">
          {t('Older')}
        </Text>
      </View>
    </View>
  );
}

function Against({ traits, onOpen }: { traits: TasteTrait[]; onOpen: (t: TasteTrait) => void }) {
  return (
    <View className="flex-row flex-wrap items-center gap-2" testID="taste-against">
      <Text variant="muted">{t('You see less of')}</Text>
      {traits.map((x) => (
        <Pressable
          key={x.key}
          testID={`taste-${x.key}`}
          role="button"
          onPress={() => onOpen(x)}
          className={cn(
            'h-11 justify-center rounded-md border-rule border-dashed border-tone-strong px-3 active:bg-accent',
            Platform.select({ web: 'hover:bg-accent' }),
          )}>
          <Text variant="ui-strong">{t(x.label)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------ mood and names

function Moods({ taste }: { taste: Taste }) {
  const shown = taste.moods.slice(0, MOODS);
  return (
    <View className="gap-3" testID="taste-moods">
      <View className="gap-0.5">
        <SectionTitle title={t('Your mood lately')} />
        <Text variant="muted">{t('From what you read in the last 30 days.')}</Text>
      </View>
      <View className="flex-row">
        {shown.map((m) => {
          const size = Math.max(6, Math.round(DOT * Math.sqrt(m.share / shown[0].share)));
          const main = m.key === taste.mood?.key;
          return (
            <View key={m.key} className="items-center gap-1" style={{ width: `${100 / MOODS}%` }}>
              <View className="items-center justify-center" style={{ height: DOT }}>
                <View className={cn('rounded-full', main ? 'bg-foreground' : 'bg-tone-strong')} style={{ width: size, height: size }} />
              </View>
              <Text variant={main ? 'caption-strong' : 'caption'} numberOfLines={1}>
                {m.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function Names({ people }: { people: TastePerson[] }) {
  return (
    <View className="gap-3" testID="taste-people">
      <SectionTitle title={t('Names you come back to')} />
      <View className="flex-row gap-3">
        {people.map((p) => (
          <Name key={`${p.person?.id ?? ''}${p.name}`} p={p} />
        ))}
      </View>
    </View>
  );
}

function Name({ p }: { p: TastePerson }) {
  const link = usePersonLink(p.person);
  const [width, setWidth] = useState(0);
  return (
    <Pressable
      role={p.person ? 'link' : undefined}
      disabled={!p.person}
      {...link}
      onLayout={(e) => setWidth(Math.min(160, e.nativeEvent.layout.width))}
      className="min-w-0 gap-1.5"
      style={{ flex: 1, maxWidth: 160 }}>
      {width ? <PersonPicture person={p.person ?? { id: 0, name: p.name, kind: 'person', image: null }} size={width} /> : null}
      <View className="gap-0.5">
        <Text variant="ui-strong" numberOfLines={2}>
          {p.name}
        </Text>
        <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>
          {p.titles.join(', ')}
        </Text>
      </View>
    </Pressable>
  );
}

// ------------------------------------------------------------------ where it comes from

function Origins() {
  const rows: { icon: IconName; title: string; line: string }[] = [
    { icon: 'pages', title: t('What you read'), line: t('How much of it, and how lately') },
    { icon: 'star', title: t('Your ratings'), line: t('A high one adds, a low one takes away') },
    { icon: 'library', title: t('Your library'), line: t('What you saved, and what you dropped') },
    { icon: 'eye', title: t('Pages you opened'), line: t('A series or book you looked at counts a little') },
  ];
  return (
    <View className="gap-3" testID="taste-origins">
      <SectionTitle title={t('Where this comes from')} />
      <View className="overflow-hidden rounded-lg border border-border bg-card">
        {rows.map((r, i) => (
          <View key={r.icon} className={cn('flex-row items-center gap-3 px-3 py-2.5', i < rows.length - 1 && 'border-b-hairline border-border')}>
            <View className="h-8 w-8 items-center justify-center rounded-md border-hairline border-border bg-background">
              <Icon name={r.icon} size={17} />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text variant="ui-strong">{r.title}</Text>
              <Text variant="caption" className="text-muted-foreground">
                {r.line}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <Text variant="caption" className="text-muted-foreground">
        {t('Discover picks by this. Other readers do not see this page, but whoever runs the server can open its database.')}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------------ the sheet

function TraitSheet({ trait, onClose }: { trait: TasteTrait | null; onClose: () => void }) {
  // the last one stays in the sheet while it slides away; what it opens waits until it has gone (iOS shows one at a time)
  const [last, setLast] = useState(trait);
  if (trait && trait !== last) setLast(trait);
  const next = useRef<(() => void) | null>(null);
  const shown = trait ?? last;
  return (
    <SheetFrame
      testID="taste-sheet"
      visible={!!trait}
      onClose={onClose}
      onHidden={() => {
        const go = next.current;
        next.current = null;
        go?.();
      }}>
      {shown ? (
        <SheetScroll>
          <View className="gap-0.5 px-3 pb-2 pt-1">
            <Text variant="title">{t(shown.label)}</Text>
            <Text variant="muted">
              {shown.weight < 0
                ? t('Discover shows you less of this.')
                : shown.recent
                  ? t('Counts for you, mostly from the last two weeks.')
                  : t('Counts for you, mostly from longer ago.')}
            </Text>
          </View>
          {shown.from.map((s) => (
            <SourceRow
              key={`${s.domain}${s.id}`}
              s={s}
              onPress={() => {
                next.current = () => router.push({ pathname: s.domain === 'book' ? '/book/[id]' : '/series/[id]', params: { id: String(s.id) } });
                onClose();
              }}
            />
          ))}
        </SheetScroll>
      ) : null}
    </SheetFrame>
  );
}

function SourceRow({ s, onPress }: { s: TasteSource; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      testID={`taste-source-${s.domain}-${s.id}`}
      role="link"
      onPress={onPress}
      className={cn('flex-row items-center gap-3 rounded-md px-3 py-2 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
      <SourceCover s={s} width={40} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="ui-strong" numberOfLines={1}>
          {s.title}
        </Text>
        <Text variant="caption" className="text-muted-foreground">
          {sourceLine(s)}
        </Text>
        {/* how much it says beside the others: solid adds, hollow takes away */}
        <View className="mt-1 h-1.5 justify-center" aria-hidden>
          <DotRow color={c.toneStrong} />
          <View
            className={cn('h-1.5 rounded-full', s.weight < 0 ? 'border-hairline border-foreground bg-popover' : 'bg-foreground')}
            style={{ width: `${Math.max(3, Math.abs(s.weight) * 100)}%` }}
          />
        </View>
      </View>
    </Pressable>
  );
}
