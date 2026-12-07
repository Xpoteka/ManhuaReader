/**
 * Calendar (1.3.0): one agenda of every release. It opens on Today; above it, what this server got on the
 * days before (one row per series a day, older days load as you scroll up); below it, what ManhuaScraper's
 * release calendar expects in the coming weeks, then series on a break. Without ManhuaScraper there is
 * only what arrived: the Reader never needs it.
 */
import type { Href } from 'expo-router';
import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  View,
} from 'react-native';

import { useTabBarSpace } from '@/components/AppNav';
import { BookCover } from '@/components/books/BookTile';
import { Cover } from '@/components/Cover';
import { PageHeader } from '@/components/PageHeader';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CaptionBox } from '@/components/ui/caption-box';
import { Icon } from '@/components/ui/icon';
import { Loader } from '@/components/ui/loader';
import { UnreadDot } from '@/components/ui/stamp';
import { Text } from '@/components/ui/text';
import type { ReleaseCalendar, ReleaseDay, ReleasePage } from '@/lib/api';
import { formatLabel, names } from '@/lib/books';
import { type AgendaBooks, type AgendaRow as Row, type AgendaSection, arrivedLine, chaptersLabel, entryNote, lateLine, timeline } from '@/lib/calendar';
import { dayLabel } from '@/lib/dates';
import { WIDE_SCREEN } from '@/lib/layout';
import { useMe } from '@/lib/me';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Scrolled this close to the top, the days before load. */
const NEAR_TOP = 400;

export default function Calendar() {
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const { client, handleError } = useSession();
  const { me, adultKey } = useMe();
  const connected = !!me?.scraper;
  const hasBooks = !!(me?.books && me.books.ebooks + me.books.audiobooks > 0);
  const chaptarr = !!me?.chaptarr;
  const key = `agenda-${adultKey}-${connected}-${hasBooks}-${chaptarr}`;

  const { data, error, loading, reload } = useApi(key, async (c) => {
    const now = Date.now();
    const [first, cal, arrived, upcoming] = await Promise.all([
      c.releases(undefined, 14),
      // the release calendar is an extra: the agenda goes on without it
      connected ? c.calendar(isoDay(new Date(now - 2 * DAY)), isoDay(new Date(now + 36 * DAY))).catch(() => null) : Promise.resolve(null),
      // books (1.4.0): what came in the last months, and what Chaptarr expects; extras too
      hasBooks ? c.arrivedBooks(isoDay(new Date(now - 120 * DAY))).catch(() => []) : Promise.resolve([]),
      chaptarr
        ? c
            .upcomingBooks(isoDay(new Date(now - 2 * DAY)), isoDay(new Date(now + 120 * DAY)))
            .then((r) => r.items)
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    return { first, cal: cal as ReleaseCalendar | null, books: { arrived, upcoming } as AgendaBooks };
  });

  // the days before the first page, loaded while scrolling up; they belong to `key`
  const [olderOf, setOlderOf] = useState<{ key: string; pages: ReleasePage[] }>({ key, pages: [] });
  const older = olderOf.key === key ? olderOf.pages : [];
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const lastPage = older.length ? older[older.length - 1] : data?.first;
  const cursor = lastPage?.more ? lastPage.before : null;

  const scroller = useRef<ScrollViewInstance>(null);
  const at = useRef({ y: 0, height: 0, viewport: 0 });
  const keep = useRef<{ y: number; height: number } | null>(null); // where we were before older days were added above
  const [todayY, setTodayY] = useState<number | null>(null);
  const placed = useRef<string | null>(null);

  const loadOlder = async () => {
    if (!client || !cursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await client.releases(cursor, 14);
      keep.current = { y: at.current.y, height: at.current.height };
      setOlderOf({ key, pages: [...older, page] });
    } catch (e) {
      setOlderError(handleError(e));
    } finally {
      setLoadingOlder(false);
    }
  };

  // open on Today, once per load of the page
  useEffect(() => {
    if (todayY == null || !data || placed.current === key) return;
    placed.current = key;
    scroller.current?.scrollTo({ y: Math.max(0, todayY - 8), animated: false });
  }, [todayY, data, key]);

  // not enough days above Today to scroll up to: get more straight away
  useEffect(() => {
    if (todayY != null && placed.current === key && cursor && !loadingOlder && !olderError && todayY < at.current.viewport) void loadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayY, cursor, key]);

  if (loading && !data) return <Loading label="Opening the calendar" />;
  if (error && !data) return <ErrorView title="The calendar did not load" message={error} onRetry={() => reload()} />;

  const days: ReleaseDay[] = [...(data?.first.days ?? []), ...older.flatMap((p) => p.days)];
  // books that arrived before the oldest manhua day shown wait until those days load
  const oldest = cursor && days.length ? days.map((d) => d.day).sort()[0] : null;
  const books = data ? { ...data.books, arrived: oldest ? data.books.arrived.filter((d) => d.day >= oldest) : data.books.arrived } : undefined;
  const sections = timeline(days, data?.cal ?? null, new Date(), books);
  const empty = !days.length && sections.length === 1 && !sections[0].rows.length;

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    at.current.y = e.nativeEvent.contentOffset.y;
    if (at.current.y < NEAR_TOP && placed.current === key && cursor) void loadOlder();
  };
  const onContentSizeChange = (_w: number, h: number) => {
    const was = keep.current;
    at.current.height = h;
    if (!was) return;
    keep.current = null;
    // keep what was on screen where it was: move down by what was added above
    scroller.current?.scrollTo({ y: was.y + (h - was.height), animated: false });
  };
  const toToday = () => {
    if (todayY != null) scroller.current?.scrollTo({ y: Math.max(0, todayY - 8), animated: true });
    void reload();
  };

  const pad = wide ? 32 : 16;
  const column = { maxWidth: 960, width: '100%' as const, alignSelf: 'center' as const, paddingHorizontal: pad };

  return (
    <View className="flex-1 bg-background">
      <View style={column}>
        <PageHeader
          title="Calendar"
          testID="page-title"
          className="pb-2"
          description={
            connected || chaptarr
              ? 'What came in, and what is due next.'
              : hasBooks
                ? 'Chapters and books as your server gets them.'
                : 'Chapters as your server gets them.'
          }
          right={<Button variant="outline" size="sm" title="Today" icon="calendar" testID="agenda-today" onPress={toToday} />}
        />
      </View>
      <ScrollView
        ref={scroller}
        testID="calendar"
        className="flex-1"
        onScroll={onScroll}
        scrollEventThrottle={32}
        onLayout={(e) => (at.current.viewport = e.nativeEvent.layout.height)}
        onContentSizeChange={onContentSizeChange}
        contentContainerStyle={[column, { paddingBottom: barSpace + Math.max(40, height * 0.5) }]}>
        <View className="items-center py-4" testID="agenda-top">
          {loadingOlder ? (
            <Loader label="Loading earlier days" />
          ) : olderError ? (
            <Button variant="ghost" size="sm" title="Load earlier days" onPress={() => void loadOlder()} />
          ) : cursor ? (
            <Button variant="ghost" size="sm" title="Earlier days" onPress={() => void loadOlder()} testID="agenda-earlier" />
          ) : days.length ? (
            <Text variant="caption" className="text-muted-foreground" testID="agenda-start">
              Nothing came in before this.
            </Text>
          ) : null}
        </View>
        {sections.map((s) => (
          <View
            key={s.key}
            testID={`agenda-day-${s.key}`}
            onLayout={s.when === 'today' ? (e: LayoutChangeEvent) => setTodayY(e.nativeEvent.layout.y) : undefined}>
            <Section s={s} />
          </View>
        ))}
        {empty ? (
          <Empty
            symbol="asleep"
            title="Nothing here yet"
            text={
              connected
                ? 'Chapters your server gets show up here day by day, with the ones ManhuaScraper expects after Today.'
                : 'Chapters your server gets show up here day by day.'
            }
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({ s }: { s: AgendaSection }) {
  const today = s.when === 'today';
  return (
    <View className={cn('pb-2', today && 'pt-2')}>
      <View className="mb-1 mt-4 flex-row items-center gap-2">
        <CaptionBox className={s.when === 'past' ? 'bg-muted-foreground' : undefined}>{s.title}</CaptionBox>
        {today ? <View className="h-px flex-1 bg-keyline" /> : null}
      </View>
      {s.rows.map((r) => (
        <AgendaItem key={r.key} r={r} />
      ))}
      {today && !s.rows.length ? (
        <Text variant="muted" className="py-3 pl-2">
          Nothing yet today.
        </Text>
      ) : null}
    </View>
  );
}

function AgendaItem({ r }: { r: Row }) {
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
        label={b.kind === 'audiobook' ? 'audiobook' : 'book'}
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
        line={[u.kind === 'audiobook' ? 'Audiobook' : 'Book', u.author, u.series].filter(Boolean).join(', ')}
        right={<Badge variant="outline" label={u.has_file ? 'Here' : 'Expected'} />}
        label={u.has_file ? 'here' : 'expected'}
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
        testID={`arrived-${g.series_id}`}
        seriesId={g.series_id}
        poster={g.poster}
        title={g.series_title}
        line={line}
        dim={read}
        right={read ? <Icon name="check" size={14} className="text-muted-foreground" /> : <UnreadDot />}
        label={read ? 'read' : g.count > 1 && g.unread < g.count ? `${g.unread} unread` : undefined}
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
      line={r.type === 'late' ? lateLine(w) : w.last_release_at ? lastChapter(w.last_release_at) : 'No chapter for a long time'}
      right={r.type === 'late' ? <Badge variant="outline" label="Late" /> : undefined}
      label={r.type === 'late' ? 'late' : undefined}
    />
  );
}

/** "Last chapter yesterday", "Last chapter on Monday", "Last chapter on 7 Sep". */
function lastChapter(iso: string): string {
  const when = dayLabel(iso);
  return `Last chapter ${when === 'Today' || when === 'Yesterday' ? when.toLowerCase() : `on ${when}`}`;
}

/** A row of the agenda: the cover, the series, what came or is coming, and a mark at the right. */
function AgendaRow({
  href,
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
      accessibilityLabel={[title, line, label].filter(Boolean).join(', ')}
      className={cn(
        'min-h-[52px] flex-row items-center gap-3 border-b-hairline border-border py-2 pl-2 pr-1',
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
        <Text numberOfLines={1} variant={dim ? 'ui' : 'ui-strong'} className={dim ? 'text-muted-foreground' : ''}>
          {title}
        </Text>
        <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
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
