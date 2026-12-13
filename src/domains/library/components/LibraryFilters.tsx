/**
 * The Library's sort and filter sheets. Sort: one of five orders, and which way round. Filter (1.14.0): a
 * short first page (which library, Unread, this device, 18+) and one row for each kind of filter, which opens
 * its own page in the same sheet: My status, media, when the newest chapter came out, series status, type,
 * genres, tags, staff, studios and publishers. Only the values the library has, most common first. Filters
 * of different kinds all have to match; within one kind, any value does. A page slides in from the right and
 * goes back with the arrow, Escape, Android's back button or a swipe right that follows the finger (1.20.0).
 */
import { type ReactNode, useEffect, useMemo, useState, useTransition } from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { FilterNames } from '../model/types';
import { cached, load } from '@/shared/api/cache';
import {
  activeFilters,
  creditChoices,
  type Credited,
  filterChoices,
  isAscending,
  labelOf,
  type LibraryCard,
  type LibraryFilters,
  type LibrarySort,
  type LibraryView,
  MEDIA,
  MY_STATES,
  myStateLabel,
  NO_FILTERS,
  type ReleasedWithin,
  reverseFor,
  sameCredit,
  SORTS,
} from '../model/library';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { OPEN } from '@/shared/ui/organisms/sheet/sheetMotion';
import { SwipeBack } from '@/shared/ui/organisms/sheet/SwipeBack';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { FilterChip, Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import { N_, t, translated } from '@/shared/i18n/i18n';

const SORT_ICONS: Record<LibrarySort, IconName> = {
  title: 'sort-az',
  released: 'calendar',
  added: 'server',
  recent: 'clock',
  chapters: 'pages',
};

export const RELEASED: { value: ReleasedWithin; label: string }[] = translated([
  { value: 'any', label: N_('Any time') },
  { value: 'day', label: N_('Last 24 hours') },
  { value: 'week', label: N_('This week') },
  { value: 'month', label: N_('This month') },
]);

export function SortSheet({
  visible,
  view,
  onChange,
  onClose,
}: {
  visible: boolean;
  view: LibraryView;
  onChange: (sort: LibrarySort, reverse: boolean) => void;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <SheetFrame visible={visible} onClose={onClose} onHidden={() => setMounted(false)} testID="sort-sheet">
      <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">{t('Sort by')}</Text>
      {SORTS.map((o) => {
        const on = view.sort === o.value;
        return (
          <Pressable
            key={o.value}
            testID={`sort-${o.value}`}
            role="radio"
            aria-checked={on}
            onPress={() => {
              onChange(o.value, on ? !view.reverse : false);
              onClose();
            }}
            className={cn('min-h-12 flex-row items-center gap-3 rounded-md px-3 py-1.5 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
            <Icon name={SORT_ICONS[o.value]} size={18} className={on ? 'text-foreground' : 'text-muted-foreground'} />
            <View className="min-w-0 flex-1">
              <Text variant={on ? 'ui-strong' : 'ui'}>{o.label}</Text>
              <Text variant="caption" className="text-muted-foreground">
                {on && view.reverse ? t('The other way round') : o.line}
              </Text>
            </View>
            {on ? <Icon name={isAscending(view) ? 'sort-up' : 'sort-down'} size={18} /> : null}
          </Pressable>
        );
      })}
      <View className="flex-row items-center justify-between gap-3 px-3 pb-1 pt-3">
        <Text variant="caption-strong" className="text-muted-foreground">{t('Order')}</Text>
        <Segmented
          label={t('Order')}
          size="sm"
          value={isAscending(view) ? 'up' : 'down'}
          onChange={(v) => {
            onChange(view.sort, reverseFor(view.sort, v === 'up'));
            onClose();
          }}
          options={[
            { value: 'up', label: t('Ascending'), icon: 'sort-up', testID: 'order-ascending' },
            { value: 'down', label: t('Descending'), icon: 'sort-down', testID: 'order-descending' },
          ]}
        />
      </View>
    </SheetFrame>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2 px-3 py-2.5">
      <Text variant="caption-strong" className="text-muted-foreground">
        {title}
      </Text>
      <View className="flex-row flex-wrap gap-2">{children}</View>
    </View>
  );
}

/** Where the open page sits while the first page shows: far off to the right. */
const AWAY = 10000;
/** The first page while a page lies over it: in the same place, never pressed. */
const UNDER = { position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none' } as ViewStyle;

/** The pages of the Filter sheet, in the order of their rows. */
type Page = 'mine' | 'media' | 'released' | 'status' | 'types' | 'genres' | 'tags' | 'staff' | 'studios';
const PAGES: { page: Page; title: string; hint?: string }[] = translated([
  { page: 'mine', title: N_('My status'), hint: N_('Your status in My library. For the rest: what you have read of it so far.') },
  { page: 'media', title: N_('Media') },
  { page: 'released', title: N_('Released'), hint: N_('When the newest chapter came out.') },
  { page: 'status', title: N_('Series status') },
  { page: 'types', title: N_('Type') },
  { page: 'genres', title: N_('Genres') },
  { page: 'tags', title: N_('Tags') },
  { page: 'staff', title: N_('Staff'), hint: N_('Authors, artists and everyone else credited.') },
  { page: 'studios', title: N_('Studios and publishers') },
], ['title', 'hint']);

/** Every card has exactly one of these, so a single value is no choice (My status too, but that row is always there: readers look for it). */
const ONE_EACH: Page[] = ['media', 'status', 'types'];

/** One value of a page: a chip. */
type Choice = { key: string; label: string; count?: number; icon?: IconName; active: boolean; press: () => void; search?: string };

/** How many chips a long page shows before "Show more". */
const FIRST = 40;
/** A page with more choices than this gets a search field. */
const SEARCH_FROM = 16;

/**
 * Who the Staff and Studios filters can offer: loaded when the sheet opens (not with the Library, it is only
 * needed here), shared for the session and asked again when it is a few minutes old.
 */
function useFilterNames(wanted: boolean): FilterNames | null {
  const { client } = useSession();
  const { adultKey } = useMe();
  const key = `library-people-${adultKey}`;
  const [held, setHeld] = useState<{ key: string; names: FilterNames } | null>(null);
  useEffect(() => {
    if (!wanted || !client) return;
    const have = cached<FilterNames>(client, key);
    if (have && Date.now() - have.at < 5 * 60_000) return;
    let gone = false;
    load(client, key, () => client.libraryPeople())
      .then((names) => {
        if (!gone) setHeld({ key, names });
      })
      .catch(() => {}); // offline, or a server before 1.14.0: no such filters
    return () => {
      gone = true;
    };
  }, [wanted, client, key]);
  return (held?.key === key ? held.names : null) ?? cached<FilterNames>(client, key)?.data ?? null;
}

/** "Action, Fantasy +2": what is picked on a page, for its row. */
function summary(labels: string[]): string | null {
  if (!labels.length) return null;
  return labels.length > 2 ? `${labels.slice(0, 2).join(', ')} +${labels.length - 2}` : labels.join(', ');
}

function Row({ title, value, onPress, testID }: { title: string; value: string | null; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={`${title}: ${value ?? 'any'}`}
      onPress={onPress}
      className={cn('min-h-11 flex-row items-center gap-3 rounded-md px-3 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
      <Text variant="ui" className="shrink-0">
        {title}
      </Text>
      <Text variant={value ? 'ui-strong' : 'ui'} numberOfLines={1} className={cn('min-w-0 flex-1 text-right', !value && 'text-muted-foreground')}>
        {value ?? t('Any')}
      </Text>
      <Icon name="chevron" size={16} className="text-muted-foreground" />
    </Pressable>
  );
}

type FilterSheetProps = {
  visible: boolean;
  filters: LibraryFilters;
  /** The series and books the filters choose from (this scope), to offer only values that are there. */
  series: LibraryCard[];
  /** A group above the filters: which library (from the Library screen). */
  top?: ReactNode;
  /** More chips for the Show group, after Unread: this device, 18+ (from the Library screen). */
  show?: ReactNode;
  /** How many series show with these filters. */
  shown: number;
  onChange: (f: LibraryFilters) => void;
  onClose: () => void;
};

/**
 * Mounts the FilterSheet body only while the sheet is open or animating closed, so computing
 * filterChoices/creditChoices across thousands of series never runs during Library startup or search typing.
 */
export function FilterSheet(props: FilterSheetProps) {
  const [mounted, setMounted] = useState(props.visible);
  if (props.visible && !mounted) setMounted(true);
  if (!mounted) return null;
  return <FilterSheetOpen {...props} onHidden={() => setMounted(false)} />;
}

function FilterSheetOpen({ visible, filters: current, series, shown, onChange, onClose, top, show, onHidden }: FilterSheetProps & { onHidden: () => void }) {
  const { height } = useWindowDimensions();
  const c = useColors();
  // a tap lights its chip at once; the Library behind catches up without holding the finger (a transition)
  const [filters, setDraft] = useState(current);
  const [seen, setSeen] = useState(current);
  if (current !== seen) {
    setSeen(current);
    setDraft(current);
  }
  const [, later] = useTransition();
  const change = (f: LibraryFilters) => {
    setDraft(f);
    later(() => onChange(f));
  };
  // which page is open (null: the first one); the sheet always opens on its first page
  const [page, setPage] = useState<Page | null>(null);
  const [was, setWas] = useState(visible);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(FIRST);
  // the first page's height: a page with little on it is as tall, so the sheet doesn't jump down and up
  const [firstHeight, setFirstHeight] = useState(0);
  // A page lies over the first page and slides (1.20.0): x is how far right of its place it is (0: open,
  // the width: gone, AWAY while the first page shows). `under`: the first page shows beneath it, while a
  // page slides in, goes back or follows a finger.
  const still = useReducedMotion();
  const x = useSharedValue(AWAY);
  const width = useSharedValue(0);
  const [under, setUnder] = useState(false);
  const goTo = (p: Page | null) => {
    setPage(p);
    setQuery('');
    setLimit(FIRST);
  };
  /** Gone back: the first page alone again. */
  const landed = () => {
    goTo(null);
    setUnder(false);
    x.set(AWAY);
  };
  const open = (p: Page) => {
    goTo(p);
    setUnder(true);
    x.set(width.get());
    x.set(withTiming(0, still ? { duration: 0 } : OPEN, (done) => (done ? scheduleOnRN(setUnder, false) : undefined)));
  };
  /** The arrow, Escape, Android's back button: the page slides away to the right. */
  const back = () => {
    setUnder(true);
    x.set(withTiming(width.get(), still ? { duration: 0 } : OPEN, (done) => (done ? scheduleOnRN(landed) : undefined)));
  };
  if (visible !== was) {
    setWas(visible);
    if (visible) {
      goTo(null);
      setUnder(false);
      x.set(AWAY);
    }
  }
  const firstStyle = useAnimatedStyle(() => {
    // under a page it lies a little to the left and faded, and comes in with the page going away
    const w = width.get();
    const across = w ? Math.min(1, Math.max(0, x.get() / w)) : 1;
    return { opacity: 0.4 + 0.6 * across, transform: [{ translateX: -(1 - across) * w * 0.3 }] };
  });
  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const edgeStyle = useAnimatedStyle(() => ({ opacity: x.get() > 0.5 ? 1 : 0 }));

  const names = useFilterNames(visible);
  const choices = useMemo(() => filterChoices(series), [series]);
  const staffChoices = useMemo(() => (names ? creditChoices(names.staff, series) : []), [names, series]);
  const studioChoices = useMemo(() => (names ? creditChoices(names.studios, series) : []), [names, series]);

  const flip = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const flipCredit = (list: Credited[], who: Credited) =>
    list.some((c) => sameCredit(c, who)) ? list.filter((c) => !sameCredit(c, who)) : [...list, { name: who.name, ids: who.ids }];
  const mine = filters.mine ?? [];
  const media = filters.media ?? [];
  const tags = filters.tags ?? [];
  const staff = filters.staff ?? [];
  const studios = filters.studios ?? [];

  /** What a list offers: its values with their counts, and what is picked though nothing here has it (count 0). */
  const listed = (values: [string, number][], picked: string[], set: (next: string[]) => LibraryFilters, id: string, label = (v: string) => v): Choice[] =>
    [...picked.filter((v) => !values.some(([x]) => x === v)).map((v): [string, number] => [v, 0]), ...values].map(([v, count]) => ({
      key: `filter-${id}-${v}`,
      label: label(v),
      search: `${label(v)} ${v}`.toLowerCase(), // the reader's word or the site's
      count,
      active: picked.includes(v),
      press: () => change(set(flip(picked, v))),
    }));
  const credited = (values: { who: Credited; count: number }[], picked: Credited[], set: (next: Credited[]) => LibraryFilters, id: string): Choice[] =>
    [...picked.filter((c) => !values.some((x) => sameCredit(x.who, c))).map((who) => ({ who, count: 0 })), ...values].map(({ who, count }) => ({
      key: `filter-${id}-${who.name}`,
      label: who.name,
      count,
      active: picked.some((c) => sameCredit(c, who)),
      press: () => change(set(flipCredit(picked, who))),
      search: `${who.name} ${who.native ?? ''}`.toLowerCase(),
    }));

  // Each page: what is picked on it (for its row), how many values the library has for it, the page without
  // its picks, and its chips, made only for the page that is open (staff and tags run to thousands).
  const pages: Record<Page, { picked: string[]; values: number; clear: LibraryFilters; choices: () => Choice[] }> = {
    mine: {
      picked: MY_STATES.filter((o) => mine.includes(o.value)).map((o) => o.label),
      values: choices.mine.length,
      clear: { ...filters, mine: [] },
      choices: () =>
        MY_STATES.filter((o) => mine.includes(o.value) || choices.mine.some(([v]) => v === o.value)).map((o) => ({
          key: `filter-mine-${o.value}`,
          label: o.label,
          count: choices.mine.find(([v]) => v === o.value)?.[1] ?? 0,
          active: mine.includes(o.value),
          press: () => change({ ...filters, mine: flip(mine, o.value) }),
        })),
    },
    media: {
      picked: MEDIA.filter((o) => media.includes(o.value)).map((o) => o.label),
      values: choices.media.length,
      clear: { ...filters, media: [] },
      choices: () =>
        MEDIA.filter((o) => media.includes(o.value) || choices.media.some(([v]) => v === o.value)).map((o) => ({
          key: `filter-media-${o.value}`,
          label: o.label,
          icon: o.icon,
          count: choices.media.find(([v]) => v === o.value)?.[1] ?? 0,
          active: media.includes(o.value),
          press: () => change({ ...filters, media: flip(media, o.value) }),
        })),
    },
    released: {
      picked: filters.released === 'any' ? [] : [RELEASED.find((o) => o.value === filters.released)!.label],
      values: RELEASED.length,
      clear: { ...filters, released: 'any' },
      choices: () =>
        RELEASED.map((o) => ({
          key: `filter-released-${o.value}`,
          label: o.label,
          active: filters.released === o.value,
          press: () => change({ ...filters, released: o.value }),
        })),
    },
    status: {
      picked: filters.status.map(labelOf),
      values: choices.status.length,
      clear: { ...filters, status: [] },
      choices: () => listed(choices.status, filters.status, (status) => ({ ...filters, status }), 'status', labelOf),
    },
    types: {
      picked: filters.types.map(labelOf),
      values: choices.types.length,
      clear: { ...filters, types: [] },
      choices: () => listed(choices.types, filters.types, (types) => ({ ...filters, types }), 'type', labelOf),
    },
    genres: {
      picked: filters.genres.map((v) => t(v)),
      values: choices.genres.length,
      clear: { ...filters, genres: [] },
      choices: () => listed(choices.genres, filters.genres, (genres) => ({ ...filters, genres }), 'genre', t),
    },
    tags: {
      picked: tags.map((v) => t(v)),
      values: choices.tags.length,
      clear: { ...filters, tags: [] },
      choices: () => listed(choices.tags, tags, (next) => ({ ...filters, tags: next }), 'tag', t),
    },
    staff: {
      picked: staff.map((c) => c.name),
      values: staffChoices.length,
      clear: { ...filters, staff: [] },
      choices: () => credited(staffChoices, staff, (next) => ({ ...filters, staff: next }), 'staff'),
    },
    studios: {
      picked: studios.map((c) => c.name),
      values: studioChoices.length,
      clear: { ...filters, studios: [] },
      choices: () => credited(studioChoices, studios, (next) => ({ ...filters, studios: next }), 'studio'),
    },
  };
  // a row only where there is a choice to make: something picked, or values to pick from (for what every
  // card has one of, as media, status and type, more than one value)
  const worth = (p: Page) => pages[p].picked.length > 0 || pages[p].values > (ONE_EACH.includes(p) ? 1 : 0);
  const n = activeFilters(filters);
  const unreadCount = useMemo(() => series.filter((s) => s.unread > 0).length, [series]);
  // the first page is a short list of rows: let it show all of them where the screen has the room
  const cap = Math.max(260, height * 0.7);

  let first: ReactNode = null;
  let body: ReactNode = null;
  if (!page || under) {
    first = (
      <>
        <View className="h-11 flex-row items-center justify-between px-3">
          <Text variant="subheading">{t('Filters')}</Text>
          <Button testID="filters-clear" title={t('Clear all')} variant="link" size="sm" disabled={!n} onPress={() => change(NO_FILTERS)} />
        </View>
        <SheetScroll style={{ maxHeight: cap }} contentContainerStyle={{ paddingBottom: 8 }}>
          <View onLayout={(e) => setFirstHeight(Math.min(cap, e.nativeEvent.layout.height + 8))}>
            {top}
            <Group title={t('Show')}>
              <FilterChip
                testID="filter-unread"
                icon="eye"
                label={t('Unread {unreadCount}', { unreadCount })}
                active={!!filters.unread}
                onPress={() => change({ ...filters, unread: !filters.unread })}
              />
              {show}
            </Group>
            <View className="mx-3 my-1 border-b-hairline border-border" />
            {PAGES.filter((p) => worth(p.page)).map((p) => (
              <Row key={p.page} testID={`filter-row-${p.page}`} title={p.title} value={summary(pages[p.page].picked)} onPress={() => open(p.page)} />
            ))}
          </View>
        </SheetScroll>
      </>
    );
  }
  if (page) {
    const info = PAGES.find((p) => p.page === page)!;
    const all = pages[page].choices();
    const q = query.trim().toLowerCase();
    // the picked ones first, then the most common; a search looks through all of them
    const found = q ? all.filter((c) => (c.search ?? c.label.toLowerCase()).includes(q)) : [...all.filter((c) => c.active), ...all.filter((c) => !c.active)];
    const list = found.slice(0, limit);
    body = (
      <>
        <View className="h-11 flex-row items-center gap-1 pr-3">
          <IconButton testID="filter-back" icon="back" label={t('Back to all filters')} size="sm" className="w-10" onPress={back} />
          <Text variant="subheading" testID="filter-page-title" numberOfLines={1} className="min-w-0 flex-1">
            {info.title}
          </Text>
          <Button
            testID="filter-page-clear"
            title={t('Clear')}
            variant="link"
            size="sm"
            disabled={!pages[page].picked.length}
            onPress={() => change(pages[page].clear)}
          />
        </View>
        <View style={{ minHeight: Math.max(0, firstHeight), maxHeight: cap }}>
          {info.hint ? (
            <Text variant="caption" className="px-3 pb-1 text-muted-foreground">
              {info.hint}
            </Text>
          ) : null}
          {all.length > SEARCH_FROM ? (
            <View className="px-3 pb-2 pt-1">
              <Input
                testID="filter-search"
                icon="search"
                placeholder={t('Search {n} {title}', { n: all.length, title: info.title.toLowerCase() })}
                accessibilityLabel={t('Search {title}', { title: info.title.toLowerCase() })}
                value={query}
                onChangeText={(t) => {
                  setQuery(t);
                  setLimit(FIRST);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
              />
            </View>
          ) : null}
          <SheetScroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 8 }}>
            <View className="flex-row flex-wrap gap-2 px-3 py-1.5">
              {list.map((c) => (
                <FilterChip
                  key={c.key}
                  testID={c.key}
                  icon={c.icon}
                  label={c.count === undefined ? c.label : `${c.label} ${c.count}`}
                  active={c.active}
                  onPress={c.press}
                />
              ))}
              {found.length > list.length ? (
                <Button
                  testID="filter-more"
                  variant="link"
                  size="sm"
                  title={t('Show more, {n} left', { n: found.length - list.length })}
                  onPress={() => setLimit(limit + 100)}
                />
              ) : null}
            </View>
            {!found.length ? (
              <Text variant="muted" testID="filter-none" className="px-3 py-2">
                {q ? t('Nothing here matches “{query}”.', { query: query.trim() }) : t('Nothing to choose from here.')}
              </Text>
            ) : null}
          </SheetScroll>
        </View>
      </>
    );
  }

  return (
    <SheetFrame
      visible={visible}
      onClose={onClose}
      onHidden={onHidden}
      testID="filter-sheet"
      onBack={() => {
        if (!page) return false;
        back();
        return true;
      }}>
      <View style={{ overflow: 'hidden' }} onLayout={(e) => width.set(e.nativeEvent.layout.width)}>
        {first ? (
          <Animated.View key="first" aria-hidden={!!page} style={[page ? UNDER : null, firstStyle]}>
            {first}
          </Animated.View>
        ) : null}
        {page ? (
          <SwipeBack key="page" x={x} width={width} onPeek={setUnder} onBack={landed} style={pageStyle} testID="filter-page">
            <View className="bg-popover">{body}</View>
            <Animated.View style={[{ position: 'absolute', left: -1, top: 0, bottom: 0, width: 1, backgroundColor: c.border }, edgeStyle]} />
          </SwipeBack>
        ) : null}
      </View>
      <View className="px-3 pt-2">
        <Button testID="filters-done" title={shown === 1 ? t('Show 1') : t('Show {shown}', { shown })} onPress={onClose} />
      </View>
    </SheetFrame>
  );
}

/**
 * The filters that are on, as chips beside the toolbar: tapping one turns it off. One line that scrolls
 * sideways. Wide screens only (1.15.0): a phone has no room for them, there the Filter button counts them
 * and the sheet's rows say which.
 */
export function ActiveFilters({ filters, onChange }: { filters: LibraryFilters; onChange: (f: LibraryFilters) => void }) {
  const chips: { key: string; label: string; off: LibraryFilters }[] = [];
  for (const v of filters.media ?? [])
    chips.push({
      key: `media-${v}`,
      label: MEDIA.find((m) => m.value === v)?.label ?? v,
      off: { ...filters, media: (filters.media ?? []).filter((x) => x !== v) },
    });
  if (filters.onDevice) chips.push({ key: 'device', label: t('On this device'), off: { ...filters, onDevice: false } });
  if (filters.unread) chips.push({ key: 'unread', label: t('Unread'), off: { ...filters, unread: false } });
  if (filters.released !== 'any')
    chips.push({
      key: 'released',
      label: { day: t('Released today'), week: t('Released this week'), month: t('Released this month') }[filters.released],
      off: { ...filters, released: 'any' },
    });
  for (const v of filters.mine ?? [])
    chips.push({ key: `m-${v}`, label: myStateLabel(v), off: { ...filters, mine: (filters.mine ?? []).filter((x) => x !== v) } });
  for (const v of filters.status) chips.push({ key: `s-${v}`, label: labelOf(v), off: { ...filters, status: filters.status.filter((x) => x !== v) } });
  for (const v of filters.types) chips.push({ key: `t-${v}`, label: labelOf(v), off: { ...filters, types: filters.types.filter((x) => x !== v) } });
  for (const v of filters.genres) chips.push({ key: `g-${v}`, label: t(v), off: { ...filters, genres: filters.genres.filter((x) => x !== v) } });
  for (const v of filters.tags ?? [])
    chips.push({ key: `tag-${v}`, label: t('Tag: {v}', { v: t(v) }), off: { ...filters, tags: (filters.tags ?? []).filter((x) => x !== v) } });
  for (const c of filters.staff ?? [])
    chips.push({ key: `staff-${c.name}`, label: c.name, off: { ...filters, staff: (filters.staff ?? []).filter((x) => !sameCredit(x, c)) } });
  for (const c of filters.studios ?? [])
    chips.push({ key: `studio-${c.name}`, label: c.name, off: { ...filters, studios: (filters.studios ?? []).filter((x) => !sameCredit(x, c)) } });
  if (!chips.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="active-filters" contentContainerClassName="items-center gap-2">
      {chips.map((c) => (
        <FilterChip key={c.key} testID={`active-${c.key}`} label={c.label} active onPress={() => onChange(c.off)} />
      ))}
    </ScrollView>
  );
}
