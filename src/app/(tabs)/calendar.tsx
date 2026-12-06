/**
 * Calendar (1.1.0, in place of Updates): "Coming up", ManhuaScraper's agenda of the chapters expected from
 * today (late series first, series on a break last), and "Arrived", the new chapters this server read, one
 * CaptionBox per day. Both for My library or Everything. Without ManhuaScraper only Arrived is there: the
 * Reader never needs it.
 */
import { Link, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, SectionList, useWindowDimensions, View } from 'react-native';

import { useTabBarSpace } from '@/components/AppNav';
import { Cover } from '@/components/Cover';
import { PageHeader } from '@/components/PageHeader';
import { Refresh } from '@/components/Refresh';
import { UpdateRow } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { CaptionBox } from '@/components/ui/caption-box';
import { Segmented } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { CalendarEntry, Scope, Update, WatchItem } from '@/lib/api';
import { type AgendaSection, agenda, chaptersLabel, entryNote, lateLine } from '@/lib/calendar';
import { dayLabel, groupByDay } from '@/lib/dates';
import { WIDE_SCREEN } from '@/lib/layout';
import { linkStamp } from '@/lib/links';
import { useMe } from '@/lib/me';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

type View_ = 'coming' | 'arrived';

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default function Calendar() {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const { me, adultKey } = useMe();
  const connected = !!me?.scraper;
  const params = useLocalSearchParams<{ scope?: Scope; view?: View_; t?: string }>();
  // a link says what to show; what the reader picks afterwards is kept with that link's stamp (see Library)
  const stamp = linkStamp(params);
  const [picked, setPicked] = useState<{ stamp?: string; scope?: Scope; view?: View_ }>({});
  const mine = picked.stamp === stamp ? picked : {};
  const scope: Scope = mine.scope ?? params.scope ?? picked.scope ?? 'mine';
  const chosen: View_ | null = mine.view ?? params.view ?? picked.view ?? null;
  const setScope = (v: Scope) => setPicked({ stamp, scope: v, view: chosen ?? undefined });
  const setView = (v: View_) => setPicked({ stamp, scope, view: v });
  const view: View_ = connected ? (chosen ?? 'coming') : 'arrived';

  const { data, error, loading, refreshing, reload } = useApi(`calendar-${view}-${scope}-${adultKey}`, async (client) => {
    if (view === 'arrived') return { kind: 'arrived' as const, updates: await client.updates(100, scope) };
    const now = Date.now();
    const cal = await client.calendar(ymd(new Date(now - 30 * DAY)), ymd(new Date(now + 36 * DAY)), scope);
    return { kind: 'coming' as const, sections: agenda(cal, new Date()) };
  });

  const header = (
    <PageHeader
      title="Calendar"
      testID="page-title"
      description={connected ? 'When the next chapters are due, and what came in.' : 'New chapters as your server gets them.'}>
      <View className="flex-row flex-wrap items-center gap-2">
        {connected ? (
          <Segmented
            label="What to show"
            value={view}
            onChange={setView}
            options={[
              { value: 'coming', label: 'Coming up', testID: 'calendar-coming' },
              { value: 'arrived', label: 'Arrived', testID: 'calendar-arrived' },
            ]}
          />
        ) : null}
        <Segmented
          label="Whose calendar"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: 'My library', testID: 'calendar-mine' },
            { value: 'server', label: 'Everything', testID: 'calendar-server' },
          ]}
        />
      </View>
    </PageHeader>
  );

  const listStyle = { paddingHorizontal: wide ? 32 : 16, paddingBottom: barSpace + 40, maxWidth: 960, width: '100%' as const, alignSelf: 'center' as const };
  const caption = (title: string) => (
    <View className="mb-1 mt-4">
      <CaptionBox>{title}</CaptionBox>
    </View>
  );

  if (loading && !data) return <Loading label="Opening the calendar" />;
  if (error && !data) return <ErrorView title="The calendar did not load" message={error} onRetry={() => reload()} />;
  const refresh = <Refresh refreshing={refreshing} onRefresh={() => reload(true)} />;

  if (!data || data.kind === 'arrived') {
    const list = data?.kind === 'arrived' ? data.updates : [];
    return (
      <SectionList<Update>
        testID="calendar"
        className="flex-1 bg-background"
        sections={groupByDay(list, (u) => u.downloaded_at)}
        keyExtractor={(u) => String(u.id)}
        contentContainerStyle={listStyle}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => caption(section.title)}
        renderItem={({ item }) => <UpdateRow u={item} testID={`update-${item.id}`} />}
        ListEmptyComponent={
          scope === 'mine' ? (
            <Empty title="No new chapters in your library" text="New chapters of series on your shelf show up here. Everything shows all of them." />
          ) : (
            <Empty title="No chapters yet" text="Chapters your server gets show up here, newest first." />
          )
        }
        refreshControl={refresh}
        stickySectionHeadersEnabled={false}
      />
    );
  }

  return (
    <SectionList<CalendarEntry | WatchItem, AgendaSection>
      testID="calendar"
      className="flex-1 bg-background"
      sections={data.sections as (AgendaSection & { data: (CalendarEntry | WatchItem)[] })[]}
      keyExtractor={(item, i) => `${item.scraper_series_id}-${'at' in item ? item.at : item.status}-${i}`}
      contentContainerStyle={listStyle}
      ListHeaderComponent={header}
      renderSectionHeader={({ section }) => caption(section.title)}
      renderItem={({ item, section }) =>
        section.kind === 'day' ? (
          <AgendaRow
            title={item.title}
            seriesId={item.series_id}
            line={chaptersLabel((item as CalendarEntry).numbers)}
            note={entryNote(item as CalendarEntry)}
          />
        ) : section.kind === 'late' ? (
          <AgendaRow title={item.title} seriesId={item.series_id} line={lateLine(item as WatchItem)} note={{ label: 'Late', variant: 'outline' }} />
        ) : (
          <AgendaRow
            title={item.title}
            seriesId={item.series_id}
            line={
              (item as WatchItem).last_release_at
                ? `Last chapter ${dayLabel((item as WatchItem).last_release_at!).toLowerCase()}`
                : 'No chapter for a long time'
            }
          />
        )
      }
      ListEmptyComponent={
        scope === 'mine' ? (
          <Empty
            symbol="asleep"
            title="Nothing due in your library"
            text="Series on your shelf that ManhuaScraper follows show their next chapters here. Everything shows all of them."
          />
        ) : (
          <Empty symbol="asleep" title="Nothing due" text="ManhuaScraper has no dates or guesses for the coming weeks." />
        )
      }
      refreshControl={refresh}
      stickySectionHeadersEnabled={false}
    />
  );
}

/** A series on the agenda: its cover, the chapters, and a badge for how sure the date is. Opens the series when it is here. */
function AgendaRow({
  title,
  seriesId,
  line,
  note,
}: {
  title: string;
  seriesId: number | null;
  line: string;
  note?: { label: string; variant: 'outline' | 'wash' | 'solid' };
}) {
  const body = (
    <Pressable
      testID={seriesId ? `agenda-${seriesId}` : undefined}
      disabled={!seriesId}
      accessibilityLabel={`${title}, ${line}${note ? `, ${note.label}` : ''}`}
      className={cn(
        'min-h-[52px] flex-row items-center gap-3 border-b-hairline border-border py-2 pl-2 pr-1',
        seriesId ? Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }) : '',
      )}>
      {seriesId ? <Cover seriesId={seriesId} style={{ width: 40 }} small /> : <View className="rounded-sm bg-muted" style={{ width: 40, height: 60 }} />}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} variant="ui-strong">
          {title}
        </Text>
        <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
          {line}
        </Text>
      </View>
      {note ? <Badge variant={note.variant} label={note.label} /> : null}
    </Pressable>
  );
  return seriesId ? (
    <Link href={`/series/${seriesId}`} asChild>
      {body}
    </Link>
  ) : (
    body
  );
}
