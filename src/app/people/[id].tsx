/**
 * A person's or a company's page (1.8.0): their picture, names, facts and what they are about, then
 * everything they worked on as a timeline, year by year. Series on this server open in the app (with
 * covers and what is unread); works elsewhere open on AniList or MangaUpdates.
 *
 * 1.13.0: the page opens at once. It was fetched when a finger landed on the name (warm.ts), so it is
 * usually here already; when it isn't, the page opens on what the list knew (name, picture, roles) and
 * the rest follows. It never stands behind a look-up: the server answers with what it has, and a second
 * request waits for details it is still fetching.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Platform, Pressable, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BlankCover, Cover } from '@/domains/series/components/Cover';
import { PersonPicture } from '@/domains/people/components/People';
import { Picture, useGone } from '@/shared/ui/molecules/Picture';
import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { CaptionBox } from '@/shared/ui/molecules/caption-box';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { SealMark } from '@/shared/ui/atoms/seal';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { PersonPage, PersonWork } from '@/domains/people/model/types';
import { formatPartialDate } from '@/domains/series/model/metadata';
import { careerLine, personFacts, timeline } from '@/domains/people/model/people';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { useSession } from '@/shared/session/session';
import { useApi } from '@/shared/api/useApi';
import { cn } from '@/shared/lib/utils';
import { completePerson, knownPerson, pageFromBrief, personKey, personLayout, WIDE } from '@/domains/people/services/warm';
import { num, t, tn } from '@/shared/i18n/i18n';

type Row =
  | { kind: 'controls'; key: string }
  | { kind: 'year'; key: string; year: string | null; first: boolean }
  | { kind: 'work'; key: string; w: PersonWork; last: boolean };

const open = (url: string | null) => {
  if (url) void Linking.openURL(url);
};

/** A work's picture from elsewhere (an API path), on the blank cover while it loads. */
const WorkImage = memo(function WorkImage({ path, title, seed, width }: { path: string | null; title: string; seed: number; width: number }) {
  const [gone, onGone] = useGone(path);
  const showImage = Boolean(path && !gone);
  return (
    <View className="aspect-[2/3] w-full overflow-hidden rounded-sm border-rule border-keyline">
      <BlankCover seriesId={seed} title={title} small plain={showImage} />
      {showImage ? <Picture path={path!} width={width} onGone={onGone} /> : null}
    </View>
  );
});

/** The line of the timeline, down the middle of the rail; `stopAt` ends it there (the last work). */
function Rail({ width, from = 0, stopAt, node }: { width: number; from?: number; stopAt?: number; node?: React.ReactNode }) {
  const line = stopAt === undefined ? { top: from, bottom: 0 } : { top: from, height: stopAt - from };
  return (
    <View style={{ width }} className="relative items-center">
      <View className="absolute w-px bg-border" style={{ left: width / 2, ...line }} />
      {node}
    </View>
  );
}

/** A year of the timeline. */
const YearRow = memo(function YearRow({ year, first, pad, rail }: { year: string | null; first: boolean; pad: number; rail: number }) {
  return (
    <View style={{ paddingHorizontal: pad }} className="flex-row" testID={`year-${year ?? 'unknown'}`}>
      <Rail
        width={rail}
        from={first ? 20 : 0}
        node={<View className="mt-[15px] h-3 w-3 rotate-45 rounded-[2px] border-rule border-foreground bg-background" />}
      />
      <View className="pb-2 pt-3">
        <CaptionBox>{year ?? t('Date not known')}</CaptionBox>
      </View>
    </View>
  );
});

/** One work of the timeline. A row of its own that only draws again when its work changes (1.13.0). */
const WorkRow = memo(function WorkRow({ w, last, pad, rail, thumb }: { w: PersonWork; last: boolean; pad: number; rail: number; thumb: number }) {
  const onServer = w.series_id !== null;
  const roles = w.roles.join(', ');
  const date = w.date && w.date.length > 4 ? formatPartialDate(w.date) : null;
  const line = [roles, date].filter(Boolean).join(', ');
  return (
    <View style={{ paddingHorizontal: pad }} className="flex-row">
      <Rail
        width={rail}
        stopAt={last ? 30 : undefined}
        node={
          <View
            className={cn(
              'mt-[26px] h-2.5 w-2.5 rounded-full border-rule',
              onServer ? 'border-foreground bg-foreground' : 'border-muted-foreground bg-background',
            )}
          />
        }
      />
      <Pressable
        testID={onServer ? `work-series-${w.series_id}` : 'work-elsewhere'}
        role="link"
        disabled={!onServer && !w.url}
        accessibilityLabel={onServer ? t('{title}, on this server', { title: w.title }) : w.title}
        onPress={() => (onServer ? router.push(`/series/${w.series_id}`) : open(w.url))}
        className={cn(
          'my-1 min-w-0 flex-1 flex-row items-center gap-3 rounded-md p-2',
          onServer ? 'border-rule border-keyline bg-card' : '',
          Platform.select({ web: 'cursor-pointer hover:bg-accent' }),
        )}>
        <View style={{ width: thumb }}>
          {onServer ? (
            <Cover seriesId={w.series_id!} poster={w.poster} title={w.title} small={thumb < 60} width={thumb} />
          ) : (
            <WorkImage path={w.image} title={w.title} seed={w.title.length} width={thumb} />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant={onServer ? 'ui-strong' : 'ui'} numberOfLines={2}>
            {w.title}
          </Text>
          {line ? (
            <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
              {line}
            </Text>
          ) : null}
          <View className="mt-1 flex-row flex-wrap items-center gap-1.5">
            {w.type || w.format ? <Badge variant="wash" label={w.format && w.format !== 'Manga' ? w.format : (w.type ?? w.format)!} /> : null}
            {onServer ? (
              <Badge>
                <Text>{w.unread ? tn('{n} unread', w.unread) : tn('{n} chapters', w.chapters ?? 0)}</Text>
              </Badge>
            ) : null}
            {w.adult ? <Badge variant="adult" label="18+" /> : null}
          </View>
        </View>
        {onServer && w.in_library ? <SealMark size={22} flat /> : null}
        {!onServer && w.url ? <Icon name="external" size={14} className="text-muted-foreground" /> : null}
      </Pressable>
    </View>
  );
});

export default function PersonScreen() {
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const { client } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const personId = Number(id);
  // at once, with what the server has: it never waits for a look-up (the effect below asks for the rest)
  const { data: loaded, error, loading, refreshing, reload, setData } = useApi<PersonPage>(personKey(personId), (cl) => cl.person(personId));
  const [newestFirst, setNewestFirst] = useState(false);
  const [onlyHere, setOnlyHere] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  // the page of this person (while another one's is still held, right after a change of id: nothing)
  const mine = loaded && loaded.id === personId ? loaded : null;
  // before it arrives: what the list they were tapped in knew of them
  const brief = mine ? null : knownPerson(client, personId);
  const data = useMemo(() => mine ?? (brief ? pageFromBrief(brief) : null), [mine, brief]);
  const opening = !mine;

  // details the server is still looking up: one request that waits for them (asked again if it ends without)
  const pending = mine?.details === 'pending';
  useEffect(() => {
    if (!pending || !client) return;
    let live = true;
    void (async () => {
      for (let i = 0; i < 4 && live; i++) {
        try {
          const page = await completePerson(client, personId);
          if (!live) return;
          setData(page);
          if (page.details !== 'pending') return;
        } catch {
          await new Promise((r) => setTimeout(r, 3_000));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [pending, client, personId, setData]);

  const wide = width >= WIDE;
  const pad = wide ? Math.max(32, (width - 936) / 2) : 20;
  const rail = wide ? 64 : 40;
  const { portrait, cover: thumb } = personLayout(width);
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const gone = e.nativeEvent.contentOffset.y > (wide ? 180 : 220);
      setScrolled((was) => (was === gone ? was : gone));
    },
    [wide],
  );

  const here = data ? data.works.filter((w) => w.series_id !== null).length : 0;
  const showHereOnly = onlyHere && here > 0;
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [{ kind: 'controls', key: 'controls' }];
    if (!data) return out;
    const years = timeline(data.works, newestFirst, showHereOnly);
    years.forEach((y, yi) => {
      out.push({ kind: 'year', key: `y-${y.year ?? 'none'}`, year: y.year, first: yi === 0 });
      y.works.forEach((w, wi) =>
        out.push({ kind: 'work', key: `w-${w.series_id ?? 'x'}-${w.title}-${wi}`, w, last: yi === years.length - 1 && wi === y.works.length - 1 }),
      );
    });
    return out;
  }, [data, newestFirst, showHereOnly]);

  if (!data && loading) return <Loading label={t('Opening their page')} />;
  if (!data && error) return <ErrorView title={t('This page did not load')} message={error} onRetry={() => reload()} />;
  if (!data) return null;
  const p = data;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const facts = personFacts(p);
  const long = (p.description?.length ?? 0) > (wide ? 520 : 260);
  const company = p.kind === 'company';
  const mainRoles = company ? [] : [p.author ? t('Story') : null, p.artist ? t('Art') : null].filter((x): x is string => !!x);
  const otherRoles = p.roles.filter((r) => !(company ? false : /^(story|art|story & art|original story|original creator)$/i.test(r))).slice(0, 4);

  const header = (
    <View style={{ paddingHorizontal: pad }} className={wide ? 'gap-8 pb-2 pt-6' : 'gap-6 pb-2 pt-4'} testID="person-header">
      <View className={wide ? 'flex-row gap-8' : 'flex-row gap-5'}>
        <PersonPicture person={p} size={portrait} priority="high" />
        <View className="min-w-0 flex-1 justify-end gap-2">
          <Text variant={wide ? 'title-xl' : 'title'} testID="person-name">
            {p.name}
          </Text>
          {p.native && p.native !== p.name ? <Text variant="muted">{p.native}</Text> : null}
          <View className="flex-row flex-wrap gap-1.5">
            {company ? <Badge label={p.company_type ? t('{kind} publisher', { kind: t(p.company_type) }) : t('Publisher')} /> : null}
            {mainRoles.map((r) => (
              <Badge key={r} label={r} />
            ))}
            {otherRoles.map((r) => (
              <Badge key={r} variant="wash" label={r} />
            ))}
          </View>
          {wide && facts.length ? (
            <Text variant="ui" className="text-muted-foreground" testID="person-facts">
              {facts.join(', ')}
            </Text>
          ) : null}
        </View>
      </View>
      {!wide && facts.length ? (
        <Text variant="ui" className="text-muted-foreground" testID="person-facts">
          {facts.join(', ')}
        </Text>
      ) : null}
      {p.alt_names.length ? (
        <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>{t('Also known as {v}', { v: p.alt_names.slice(0, 6).join(', ') })}</Text>
      ) : null}
      {p.description ? (
        <View className="items-start gap-1">
          <Text numberOfLines={expanded || !long ? undefined : 5} className="leading-[26px]" testID="person-about">
            {p.description}
          </Text>
          {long ? <Button variant="link" size="sm" title={expanded ? t('Show less') : t('Show more')} onPress={() => setExpanded(!expanded)} /> : null}
        </View>
      ) : null}
      {pending ? (
        <View className="flex-row items-center gap-2" testID="person-pending">
          <Loader />
          <Text variant="caption" className="text-muted-foreground">{t('Looking up their picture and works')}</Text>
        </View>
      ) : null}
      {company && p.works_total ? (
        <Text variant="ui" className="text-muted-foreground" testID="person-total">{t('{v} series in all on MangaUpdates, {here} on this server.', { v: num(p.works_total), here })}</Text>
      ) : null}
      {p.links.length ? (
        <View className="flex-row flex-wrap gap-2">
          {p.links.map((l) => (
            <Button key={l.url} variant="outline" size="sm" role="link" onPress={() => open(l.url)}>
              <Text>{l.site}</Text>
              <Icon name="external" size={14} />
            </Button>
          ))}
        </View>
      ) : null}
    </View>
  );

  const controls = (
    <View className="bg-background" style={{ paddingHorizontal: pad }}>
      <View className={cn('border-b-hairline border-border pb-3 pt-5', wide ? 'flex-row items-center gap-3' : 'gap-3')}>
        <View className={wide ? 'min-w-0 flex-1' : undefined}>
          <Text variant="heading">{company ? t('Published') : t('Works')}</Text>
          {opening ? null : (
            <Text variant="caption" className="text-muted-foreground" testID="person-career">
              {careerLine(p.works)}
            </Text>
          )}
        </View>
        <View className="flex-row items-center gap-2">
          {here > 0 && here < p.works.length ? (
            <Segmented
              size="sm"
              label={t('Which works')}
              value={showHereOnly ? 'here' : 'all'}
              onChange={(v) => setOnlyHere(v === 'here')}
              options={[
                { value: 'all', label: t('All'), testID: 'works-all' },
                { value: 'here', label: t('On this server'), testID: 'works-here' },
              ]}
            />
          ) : null}
          {p.works.length > 1 ? (
            <Button
              testID="works-order"
              variant="ghost"
              size="sm"
              title={newestFirst ? t('Newest first') : t('Oldest first')}
              icon={newestFirst ? 'sort-down' : 'sort-up'}
              onPress={() => setNewestFirst(!newestFirst)}
            />
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <View style={{ paddingTop: insets.top }} className={cn('z-10 bg-background', scrolled && 'border-b-hairline border-border')}>
        <View className="h-14 flex-row items-center gap-3" style={{ paddingHorizontal: wide ? 20 : 12 }}>
          <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="person-back" />
          <View className="min-w-0 flex-1">
            {scrolled ? (
              <Text variant="subheading" numberOfLines={1} className={wide ? 'text-center' : ''}>
                {p.name}
              </Text>
            ) : null}
          </View>
          <View style={{ width: 40 }} />
        </View>
      </View>
      <PullToRefresh refreshing={refreshing} onRefresh={() => reload(true)}>
        <FlatList
          testID="person"
          data={rows}
          keyExtractor={(r) => r.key}
          ListHeaderComponent={header}
          stickyHeaderIndices={[1]}
          onScroll={onScroll}
          scrollEventThrottle={32}
          // a few screens of works kept drawn, not twenty: their covers load when they come near
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          contentContainerStyle={{ paddingBottom: insets.bottom + 64 + miniSpace }}
          ListFooterComponent={
            opening ? (
              <View style={{ paddingHorizontal: pad }} className="flex-row items-center justify-center gap-2 py-10" testID="person-opening">
                <Loader />
                <Text variant="caption" className="text-muted-foreground">{t('Opening their page')}</Text>
              </View>
            ) : p.works.length === 0 ? (
              <View style={{ paddingHorizontal: pad }} className="py-10">
                <Text variant="muted" className="text-center">
                  {pending ? t('Their works are on their way.') : t('No works found yet.')}
                </Text>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            if (item.kind === 'controls') return controls;
            if (item.kind === 'year') return <YearRow year={item.year} first={item.first} pad={pad} rail={rail} />;
            return <WorkRow w={item.w} last={item.last} pad={pad} rail={rail} thumb={thumb} />;
          }}
        />
      </PullToRefresh>
    </View>
  );
}
