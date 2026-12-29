/**
 * Calendar (1.3.0): one agenda of every release. It opens on Today; above it, what this server got on the
 * days before (one row per series a day, older days load as you scroll up); below it, what ManhuaScraper's
 * release calendar expects in the coming weeks, then series on a break. Without ManhuaScraper there is
 * only what arrived: the Reader never needs it. It shows the reader's own library or the whole server
 * (1.50.0), and what comes out next stays in sight above the list.
 */
import type { Href } from 'expo-router';
import { Link } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { useTabBarSpace } from '@/domains/shell/components/AppNav';
import { BookCover } from '@/domains/books/components/BookTile';
import { Cover } from '@/domains/series/components/Cover';
import { PageHeader } from '@/shared/ui/organisms/PageHeader';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { Empty, ErrorView } from '@/shared/ui/organisms/states';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { Skeleton } from '@/shared/ui/atoms/misc';
import { UnreadDot } from '@/shared/ui/atoms/stamp';
import { Text } from '@/shared/ui/atoms/text';
import type { ReleaseDay, ReleasePage } from '@/domains/calendar/model/types';
import { formatLabel, names } from '@/domains/books/model/books';
import {
  type AgendaBooks,
  type AgendaRow as Row,
  type AgendaSection,
  arrivedLine,
  chaptersLabel,
  entryNote,
  lateLine,
  nextRelease,
  timeline,
} from '@/domains/calendar/model/calendar';
import {
  type AgendaExtras,
  type AgendaLocal,
  agendaExtrasKey,
  agendaLocalKey,
  agendaScope,
  CALENDAR_FRESH_MS,
  calendarFlags,
  fetchAgendaExtras,
  fetchAgendaLocal,
} from '@/domains/calendar/services/warm';
import { dayLabel } from '@/shared/lib/dates';
import { WIDE_SCREEN } from '@/shared/lib/screen';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { useApi } from '@/shared/api/useApi';
import { useWarmChapter } from '@/domains/reader/hooks/useWarmChapter';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** Scrolled this close to the top, the days before load. */
const NEAR_TOP = 400;

/*
 * The agenda is a list that only draws what is near the screen (1.11.0): a busy server gets hundreds of
 * chapters a week, and drawing every row of two weeks at once took seconds on a phone and kept tens of
 * thousands of elements alive behind the other tabs. Every part has a fixed height, so the list knows where
 * each day is (Today, and the place to keep when earlier days arrive above) without drawing it.
 */
/** The top: "Earlier days", the loader, or "Nothing came in before this". */
const TOP_H = 64;
/** A day's heading (CaptionBox), with the space above it. */
const HEAD_H = 44;
/** A row: the 60 high cover, 8 above and below, the 1px rule under it. */
const ROW_H = 77;
/** "Nothing yet today." */
const EMPTY_H = 44;
/** The space under a day, and above Today. */
const GAP = 8;
/** Rows drawn together: a day of 300 chapters is 38 pieces, drawn as they come near. */
const CHUNK = 8;

type Item =
  | { type: 'top'; key: string; height: number }
  | { type: 'part'; key: string; height: number; s: AgendaSection; rows: Row[]; first: boolean; last: boolean };

/** The sections cut into the list's pieces, each with its height. */
function pieces(sections: AgendaSection[]): Item[] {
  const out: Item[] = [{ type: 'top', key: 'top', height: TOP_H }];
  for (const s of sections) {
    const today = s.when === 'today';
    const n = Math.max(1, Math.ceil(s.rows.length / CHUNK));
    for (let i = 0; i < n; i++) {
      const rows = s.rows.slice(i * CHUNK, (i + 1) * CHUNK);
      const first = i === 0;
      const last = i === n - 1;
      const height =
        (first ? HEAD_H + (today ? GAP : 0) : 0) + rows.length * ROW_H + (first && today && !s.rows.length ? EMPTY_H : 0) + (last ? GAP : 0);
      out.push({ type: 'part', key: `${s.key}-${i}`, height, s, rows, first, last });
    }
  }
  return out;
}

const NO_EXTRAS: AgendaExtras = { cal: null, upcoming: [] };
const keyOf = (it: Item) => it.key;

export default function Calendar() {
  const language = useLanguageStamp(); // texts made in a useMemo follow it
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const { client, handleError } = useSession();
  const { me, adultKey } = useMe();
  const { connected, hasBooks, chaptarr } = calendarFlags(me);
  const { prefs, update } = usePrefs();
  const scope = agendaScope(me, prefs.calendarScope);
  const localKey = agendaLocalKey(adultKey, hasBooks, scope);
  const extrasKey = agendaExtrasKey(adultKey, connected, chaptarr, scope);

  // Local arrivals (fast SQLite / in-memory) load independently from ManhuaScraper and Chaptarr so slow
  // or offline external services never block opening the calendar, and warming shares the same keys.
  const local = useApi<AgendaLocal>(localKey, (c) => fetchAgendaLocal(c, hasBooks, Date.now(), scope), CALENDAR_FRESH_MS);
  // another choice's days never stand in for this one's: the list would be placed on them, and stay blank
  // where they were longer than its own (1.51.1)
  const agenda = local.current ? local.data : null;
  // what was asked for under one choice and comes after switching to the other is not for that one
  const shown = useRef(localKey);
  useEffect(() => {
    shown.current = localKey;
  }, [localKey]);
  // asked for all of it once: refreshes keep it whole, or the days under the reader would go
  const wholeExtras = useRef(false);
  const extras = useApi<AgendaExtras>(
    extrasKey,
    (c, pull) => (connected || chaptarr ? fetchAgendaExtras(c, connected, chaptarr, pull, Date.now(), wholeExtras.current, scope) : Promise.resolve(NO_EXTRAS)),
    CALENDAR_FRESH_MS,
  );
  // the weeks after the first two, once the reader comes near them (1.46.0)
  const { setData: setExtras } = extras;
  const due = extras.current ? extras.data : null;
  const more = !!due?.cal?.more;
  const askingMore = useRef(false);
  const loadLater = () => {
    if (!client || !more || askingMore.current) return;
    askingMore.current = true;
    wholeExtras.current = true;
    void fetchAgendaExtras(client, connected, chaptarr, false, Date.now(), true, scope)
      .then((x) => x.cal && shown.current === localKey && setExtras((cur) => (cur ? { ...cur, cal: x.cal } : x)))
      .finally(() => (askingMore.current = false));
  };
  const { reload: reloadLocal } = local;
  const { reload: reloadExtras } = extras;
  const refreshing = local.refreshing || extras.refreshing;
  const reload = useCallback((pull = false) => Promise.all([reloadLocal(pull), reloadExtras(pull)]), [reloadLocal, reloadExtras]);

  // the days before the first page, loaded while scrolling up; they belong to `localKey`
  const [olderOf, setOlderOf] = useState<{ key: string; pages: ReleasePage[] }>({ key: localKey, pages: [] });
  const older = useMemo(() => (olderOf.key === localKey ? olderOf.pages : []), [olderOf, localKey]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const lastPage = older.length ? older[older.length - 1] : agenda?.first;
  const cursor = lastPage?.more ? lastPage.before : null;

  const scroller = useRef<FlatList<Item>>(null);
  const at = useRef({ y: 0, height: 0, viewport: 0 });
  const keep = useRef<{ y: number; height: number } | null>(null); // where we were before older days were added above
  const placed = useRef<string | null>(null);

  const days: ReleaseDay[] = useMemo(() => [...(agenda?.first.days ?? []), ...older.flatMap((p) => p.days)], [agenda, older]);
  const sections = useMemo(() => {
    void language; // its texts follow it
    // books that arrived before the oldest manhua day shown wait until those days load
    const oldest = cursor && days.length ? days.map((d) => d.day).sort()[0] : null;
    const arrived = agenda?.arrived ?? [];
    const books: AgendaBooks = {
      arrived: oldest ? arrived.filter((d) => d.day >= oldest) : arrived,
      upcoming: due?.upcoming ?? [],
    };
    return timeline(days, due?.cal ?? null, new Date(), books);
  }, [days, agenda, due, cursor, language]);
  const items = useMemo(() => pieces(sections), [sections]);
  const offsets = useMemo(() => {
    const o: number[] = [];
    let y = 0;
    for (const it of items) {
      o.push(y);
      y += it.height;
    }
    return o;
  }, [items]);
  const todayIndex = useMemo(() => items.findIndex((it) => it.type === 'part' && it.first && it.s.when === 'today'), [items]);
  const todayY = todayIndex >= 0 ? offsets[todayIndex] : null;
  const getItemLayout = useCallback(
    (_: ArrayLike<Item> | null | undefined, index: number) => ({ length: items[index]?.height ?? 0, offset: offsets[index] ?? 0, index }),
    [items, offsets],
  );

  const loadOlder = async () => {
    if (!client || !cursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await client.releases(cursor, 14, scope);
      if (shown.current !== localKey) return;
      keep.current = { y: at.current.y, height: at.current.height };
      setOlderOf({ key: localKey, pages: [...older, page] });
    } catch (e) {
      setOlderError(handleError(e));
    } finally {
      setLoadingOlder(false);
    }
  };

  // open on Today, once per load of the page
  useEffect(() => {
    if (todayY == null || !agenda || placed.current === localKey) return;
    placed.current = localKey;
    scroller.current?.scrollToOffset({ offset: Math.max(0, todayY - 8), animated: false });
  }, [todayY, agenda, localKey]);

  // not enough days above Today to scroll up to: get more straight away
  useEffect(() => {
    if (todayY != null && agenda && placed.current === localKey && cursor && !loadingOlder && !olderError && todayY < at.current.viewport) void loadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayY, cursor, localKey]);

  const waiting = !agenda;
  const awaitingDue = (connected || chaptarr) && !due && !extras.error;
  const empty = !waiting && !days.length && sections.length === 1 && !sections[0].rows.length && !awaitingDue;

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    at.current.y = e.nativeEvent.contentOffset.y;
    if (at.current.y < NEAR_TOP && placed.current === localKey && cursor) void loadOlder();
  };
  const onContentSizeChange = (_w: number, h: number) => {
    const was = keep.current;
    at.current.height = h;
    if (!was) return;
    keep.current = null;
    // keep what was on screen where it was: move down by what was added above
    scroller.current?.scrollToOffset({ offset: was.y + (h - was.height), animated: false });
  };
  const toToday = () => {
    if (todayY != null) scroller.current?.scrollToOffset({ offset: Math.max(0, todayY - 8), animated: true });
    void reload();
  };

  // what comes out next, always in sight: a busy Today is longer than the screen
  const next = nextRelease(sections);
  const toNext = () => {
    const i = next ? items.findIndex((it) => it.type === 'part' && it.s.key === next.section && it.rows.some((r) => r.key === next.row)) : -1;
    if (i >= 0) scroller.current?.scrollToOffset({ offset: Math.max(0, offsets[i] - 8), animated: true });
  };

  const pad = wide ? 32 : 16;
  const column = { maxWidth: 960, width: '100%' as const, alignSelf: 'center' as const, paddingHorizontal: pad };

  return (
    <View className="flex-1 bg-background">
      <View style={column}>
        <PageHeader
          title={t('Calendar')}
          testID="page-title"
          className="pb-2"
          description={
            connected || chaptarr
              ? t('What came in, and what is due next.')
              : hasBooks
                ? t('Chapters and books as your server gets them.')
                : t('Chapters as your server gets them.')
          }
          right={<Button variant="outline" size="sm" title={t('Today')} icon="calendar" testID="agenda-today" onPress={toToday} />}
        />
        <View className={cn('gap-2 pb-2', wide && 'flex-row items-center gap-4')}>
          <Segmented
            size="sm"
            label={t('Whose releases')}
            value={scope}
            onChange={(calendarScope) => update({ calendarScope })}
            options={[
              { value: 'mine', label: t('My library'), testID: 'calendar-mine' },
              { value: 'server', label: t('Whole server'), testID: 'calendar-server' },
            ]}
          />
          {next ? (
            <Pressable testID="calendar-next" role="button" onPress={toNext} className="min-w-0 shrink flex-row items-center gap-1.5 active:opacity-60">
              <Icon name="clock" size={14} className="text-muted-foreground" />
              <Text variant="caption" numberOfLines={1} className="min-w-0 shrink text-muted-foreground">
                {t('Next: {title}, {what}, {when}', next)}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {waiting && local.error && local.checked ? (
        // under the choice, so the other one can still be picked
        <ErrorView title={t('The calendar did not load')} message={local.error} onRetry={() => void reload()} />
      ) : waiting ? (
        <View style={column} className="flex-1 overflow-hidden" role="status" accessibilityLabel={t('Opening the calendar')} testID="calendar-waiting">
          <View className="justify-center" style={{ height: HEAD_H }}>
            <Skeleton className="h-5 w-24" />
          </View>
          {Array.from({ length: 9 }, (_, i) => (
            <View key={i} className="flex-row items-center gap-3" style={{ height: ROW_H }}>
              <Skeleton style={{ width: 40, height: 60 }} />
              <View className="flex-1 gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </View>
            </View>
          ))}
        </View>
      ) : (
      /* pulled down at the top of what is loaded: the days again, and what is due (1.21.0) */
      <PullToRefresh refreshing={refreshing} onRefresh={() => void reload(true)}>
        <FlatList
          key={localKey} // each choice is a list of its own, opened on its own Today
          ref={scroller}
          testID="calendar"
          className="flex-1"
          data={items}
          keyExtractor={keyOf}
          getItemLayout={getItemLayout}
          initialScrollIndex={todayIndex > 0 ? todayIndex : undefined}
          initialNumToRender={8}
          maxToRenderPerBatch={4}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          onScroll={onScroll}
          onEndReached={loadLater}
          onEndReachedThreshold={2}
          scrollEventThrottle={32}
          onLayout={(e) => (at.current.viewport = e.nativeEvent.layout.height)}
          onContentSizeChange={onContentSizeChange}
          contentContainerStyle={[column, { paddingBottom: barSpace + Math.max(40, height * 0.5) }]}
          renderItem={({ item }) =>
            item.type === 'top' ? (
              <View className="items-center justify-center" style={{ height: TOP_H }} testID="agenda-top">
                {loadingOlder ? (
                  <Loader label={t('Loading earlier days')} />
                ) : olderError ? (
                  <Button variant="ghost" size="sm" title={t('Load earlier days')} onPress={() => void loadOlder()} />
                ) : cursor ? (
                  <Button variant="ghost" size="sm" title={t('Earlier days')} onPress={() => void loadOlder()} testID="agenda-earlier" />
                ) : days.length ? (
                  <Text variant="caption" className="text-muted-foreground" testID="agenda-start">{t('Nothing came in before this.')}</Text>
                ) : null}
              </View>
            ) : (
              <Part item={item} />
            )
          }
          ListFooterComponent={
            empty ? (
              <Empty
                symbol="asleep"
                title={scope === 'mine' ? t('Nothing from your library yet') : t('Nothing here yet')}
                text={
                  scope === 'mine'
                    ? t('New chapters and books of what is in your library show up here. The whole server has more.')
                    : connected
                    ? t('Chapters your server gets show up here day by day, with the ones ManhuaScraper expects after Today.')
                    : t('Chapters your server gets show up here day by day.')
                }
              />
            ) : undefined
          }
        />
      </PullToRefresh>
      )}
    </View>
  );
}

/** A piece of a day: its heading when it is the first, then up to CHUNK rows, all of a fixed height. */
const Part = memo(function Part({ item }: { item: Extract<Item, { type: 'part' }> }) {
  const { s, rows, first, last } = item;
  const today = s.when === 'today';
  return (
    <View testID={first ? `agenda-day-${s.key}` : undefined} style={{ height: item.height, paddingBottom: last ? GAP : 0 }}>
      {first ? (
        <View className="flex-row items-center gap-2 pb-1" style={{ height: HEAD_H + (today ? GAP : 0) }}>
          <View className="flex-1 flex-row items-center gap-2 self-end">
            <CaptionBox className={s.when === 'past' ? 'bg-muted-foreground' : undefined}>{s.title}</CaptionBox>
            {today ? <View className="h-px flex-1 bg-keyline" /> : null}
          </View>
        </View>
      ) : null}
      {rows.map((r) => (
        <AgendaItem key={r.key} r={r} />
      ))}
      {first && today && !s.rows.length ? (
        <View className="justify-center pl-2" style={{ height: EMPTY_H }}>
          <Text variant="muted">{t('Nothing yet today.')}</Text>
        </View>
      ) : null}
    </View>
  );
});

function AgendaItem({ r }: { r: Row }) {
  const warm = useWarmChapter();
  if (r.type === 'book') {
    const b = r.b;
    const done = !!b.progress?.completed;
    return (
      <AgendaRow
        href={`/book/${b.id}`}
        testID={`arrived-book-${b.id}`}
        art={<BookCover b={b} style={{ width: 40 }} small />}
        title={b.title}
        line={[formatLabel(b), names(b.authors)].filter(Boolean).join(', ')}
        dim={done}
        right={<Icon name={b.kind === 'audiobook' ? 'headphones' : 'book'} size={14} className="text-muted-foreground" />}
        label={b.kind === 'audiobook' ? t('audiobook') : t('book')}
      />
    );
  }
  if (r.type === 'upcoming') {
    const u = r.u;
    return (
      <AgendaRow
        href={null}
        testID={`upcoming-book-${u.id}`}
        art={<BookCover b={{ id: -u.id, kind: u.kind, title: u.title, authors: u.author ? [u.author] : [], cover: u.cover }} style={{ width: 40 }} small />}
        title={u.title}
        line={[u.kind === 'audiobook' ? t('Audiobook') : t('Book'), u.author, u.series].filter(Boolean).join(', ')}
        right={<Badge variant="outline" label={u.has_file ? t('Here') : t('Expected')} />}
        label={u.has_file ? t('here') : t('expected')}
      />
    );
  }
  if (r.type === 'arrived') {
    const g = r.g;
    const one = g.count === 1;
    const read = !g.unread;
    const line = one && g.last.title && g.last.title !== g.last.label ? `${g.last.label}, ${g.last.title}` : arrivedLine(g);
    return (
      <AgendaRow
        href={one ? `/read/${g.last.id}` : `/series/${g.series_id}`}
        onPressIn={one ? () => warm(g.last.id) : undefined}
        testID={`arrived-${g.series_id}`}
        seriesId={g.series_id}
        poster={g.poster}
        title={g.series_title}
        line={line}
        dim={read}
        right={read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}
        label={read ? 'read' : g.count > 1 && g.unread < g.count ? tn('{n} unread', g.unread) : undefined}
      />
    );
  }
  if (r.type === 'due') {
    const note = entryNote(r.e);
    return (
      <AgendaRow
        href={r.e.series_id ? `/series/${r.e.series_id}` : null}
        testID={r.e.series_id ? `agenda-${r.e.series_id}` : undefined}
        seriesId={r.e.series_id}
        title={r.e.title}
        line={chaptersLabel(r.e.numbers)}
        right={<Badge variant={note.variant} label={note.label} />}
        label={note.label}
      />
    );
  }
  const w = r.w;
  return (
    <AgendaRow
      href={w.series_id ? `/series/${w.series_id}` : null}
      testID={w.series_id ? `agenda-${w.series_id}` : undefined}
      seriesId={w.series_id}
      title={w.title}
      line={r.type === 'late' ? lateLine(w) : w.last_release_at ? lastChapter(w.last_release_at) : t('No chapter for a long time')}
      right={r.type === 'late' ? <Badge variant="outline" label={t('Late')} /> : undefined}
      label={r.type === 'late' ? 'late' : undefined}
    />
  );
}

/** "Last chapter yesterday", "Last chapter on Monday", "Last chapter on 7 Sep". */
function lastChapter(iso: string): string {
  const when = dayLabel(iso);
  return when === t('Today') || when === t('Yesterday') ? t('Last chapter {when}', { when: when.toLowerCase() }) : t('Last chapter on {when}', { when });
}

/** A row of the agenda: the cover, the series, what came or is coming, and a mark at the right. */
function AgendaRow({
  href,
  onPressIn,
  testID,
  seriesId,
  poster,
  art,
  title,
  line,
  right,
  dim,
  label,
}: {
  href: string | null;
  onPressIn?: () => void;
  testID?: string;
  seriesId?: number | null;
  /** In place of a series cover: a book's. */
  art?: React.ReactNode;
  poster?: string | null;
  title: string;
  line: string;
  right?: React.ReactNode;
  dim?: boolean;
  label?: string;
}) {
  const body = (
    <Pressable
      testID={testID}
      disabled={!href}
      onPressIn={onPressIn}
      accessibilityLabel={[title, line, label].filter(Boolean).join(', ')}
      style={{ height: ROW_H }}
      className={cn(
        'flex-row items-center gap-3 border-b-hairline border-border py-2 pl-2 pr-1',
        href ? Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }) : '',
      )}>
      {art ? (
        <View style={{ width: 40, height: 60 }} className="justify-center">
          {art}
        </View>
      ) : seriesId ? (
        <Cover seriesId={seriesId} poster={poster} style={{ width: 40 }} small />
      ) : (
        <View className="rounded-sm bg-muted" style={{ width: 40, height: 60 }} />
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        {/* rows have a fixed height (the list places them without drawing them): large text grows only so far */}
        <Text numberOfLines={1} maxFontSizeMultiplier={1.5} variant={dim ? 'ui' : 'ui-strong'} className={dim ? 'text-muted-foreground' : ''}>
          {title}
        </Text>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.5} variant="caption" className="text-muted-foreground">
          {line}
        </Text>
      </View>
      {right ? <View className="min-w-6 items-center">{right}</View> : null}
    </Pressable>
  );
  return href ? (
    <Link href={href as Href} asChild>
      {body}
    </Link>
  ) : (
    body
  );
}
