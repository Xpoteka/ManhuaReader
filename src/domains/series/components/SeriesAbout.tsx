/**
 * The About tab of a series page: what it is about, tags (each opens the Library filtered to it), the
 * reader's rating and lists, "Keep on this device", cast, staff (each opens their page), related series,
 * links and the details (authors, artists and publishers open their pages too). The chapters have their own tab, so this
 * can take the room it needs.
 */
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { usePersonLink } from '@/domains/people/components/People';
import { Credits, Links, People, Related, Section, Tags } from './SeriesExtras';
import { Strip } from './SeriesCard';
import { BookTile } from '@/domains/books/components/BookTile';
import { SeriesLists } from '@/domains/lists/components/SeriesLists';
import { Button } from '@/shared/ui/molecules/button';
import { Loader } from '@/shared/ui/atoms/loader';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { SeriesCredit } from '@/domains/people/model/types';
import type { SeriesDetail } from '../model/types';
import { mainCastFirst, staffByName } from '../model/metadata';
import { formatBytes } from '@/domains/reader/model/offline-types';
import { creditFacts, staffCredits } from '@/domains/people/model/people';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { rememberPerson, warmPeople } from '@/domains/people/services/warm';
import { t, tn } from '@/shared/i18n/i18n';

export type Keep = {
  supported: boolean;
  kept: boolean;
  saved: number;
  bytes: number;
  onChange: (v: boolean) => void;
};

/**
 * One fact of the Details list: a label and its value, side by side on wide screens, one under the other
 * on phones. Only the side-by-side value grows (flex-1): in a column, a growing Text has no height in the
 * apps (Yoga gives it a basis of 0), which hid every value on phones before 1.9.0.
 */
const ALT_SHOWN = 6;

/** A name in the Details that opens their page (fetched when a finger lands on it, People.tsx). */
function FactPerson({ p }: { p: SeriesCredit }) {
  const link = usePersonLink(p);
  return (
    <Pressable testID={`fact-person-${p.id}`} role="link" accessibilityLabel={t('{name}, open their page', { name: p.name })} {...link} className={Platform.select({ web: 'cursor-pointer' })}>
      <Text variant="ui" className="underline">
        {p.name}
      </Text>
    </Pressable>
  );
}

function Fact({ label, value, wide, people, children }: { label: string; value?: string; wide: boolean; people?: SeriesCredit[]; children?: ReactNode }) {
  return (
    <View className={wide ? 'flex-row gap-4 border-b-hairline border-border py-2.5' : 'gap-1 border-b-hairline border-border py-2.5'}>
      <Text variant="caption-strong" className={wide ? 'w-40 text-muted-foreground' : 'text-muted-foreground'}>
        {label}
      </Text>
      {people ? (
        <View className={cn('flex-row flex-wrap items-center', wide && 'min-w-0 flex-1')}>
          {people.map((p, i) => (
            <Fragment key={p.id}>
              <FactPerson p={p} />
              {i < people.length - 1 ? <Text variant="ui">, </Text> : null}
            </Fragment>
          ))}
        </View>
      ) : (
        <View className={wide ? 'min-w-0 flex-1' : undefined}>
          <Text variant="ui">{value}</Text>
          {children}
        </View>
      )}
    </View>
  );
}

/** What the same title also is here (1.50.0). */
function otherFormats(books: { kind: 'ebook' | 'audiobook' }[]): string {
  const ebook = books.some((b) => b.kind === 'ebook');
  if (!ebook) return t('Also as an audiobook');
  return books.some((b) => b.kind === 'audiobook') ? t('Also as a book and an audiobook') : t('Also as a book');
}

export function SeriesAbout({ s, wide, pending, keep }: { s: SeriesDetail; wide: boolean; pending: boolean; keep: Keep }) {
  const [expanded, setExpanded] = useState(false);
  const { client } = useSession();
  // 1.13.0: the pages of the people named here are fetched while this tab is read (who wrote it, who drew
  // it, who publishes it first, then the staff), so a tap on a name opens a page that is already here
  const named = s.credits;
  useEffect(() => {
    if (!named?.length) return;
    for (const p of named) rememberPerson(client, p);
    warmPeople(client, [...creditFacts(named).flatMap((f) => f.people.map((p) => p.id)), ...staffCredits(named).map((p) => p.id)]);
  }, [client, named]);
  const cast = mainCastFirst(s.characters).map((p) => ({
    name: p.name,
    sub: p.role,
    person: p,
  }));
  // 1.9.0 servers send credits: people with pages of their own. Older ones: names, and AniList links.
  const credits = s.credits;
  const staffList = staffByName(s.staff);
  const staff = staffList.some((x) => x.person.image)
    ? staffList.map((x) => ({
        name: x.name,
        sub: x.roles.join(', ') || null,
        person: x.person,
      }))
    : [];
  const staffPeople = staffCredits(credits);
  const alt = s.alt_titles.filter((t) => t && t !== s.title);
  const facts: { label: string; value?: string; people?: SeriesCredit[] }[] = [];
  // some series have 40 other titles: the first few, all of them on request
  const [allAlt, setAllAlt] = useState(false);
  if (alt.length) facts.push({ label: t('Also known as'), value: (allAlt ? alt : alt.slice(0, ALT_SHOWN)).join('\n') });
  if (credits) {
    for (const f of creditFacts(credits)) facts.push(f);
  } else {
    if (s.authors.length) facts.push({ label: s.authors.length === 1 ? t('Author') : t('Authors'), value: s.authors.join(', ') });
    if (s.artists.length) facts.push({ label: s.artists.length === 1 ? t('Artist') : t('Artists'), value: s.artists.join(', ') });
    const publishers = (s.publishers ?? []).map((p) => p.name).filter(Boolean);
    if (publishers.length) facts.push({ label: publishers.length === 1 ? t('Publisher') : t('Publishers'), value: publishers.join(', ') });
  }
  if (s.volumes) facts.push({ label: t('Volumes'), value: String(s.volumes) });
  const staffRow = credits ? <Credits title={t('Staff')} people={staffPeople} testID="staff" /> : <People title={t('Staff')} people={staff} testID="staff" />;
  const hasStaff = credits ? staffPeople.length > 0 : staff.length > 0;
  const long = (s.description?.length ?? 0) > (wide ? 640 : 280); // about six lines

  return (
    <View className={wide ? 'gap-10 pt-6' : 'gap-8 pt-5'} testID="series-about">
      {s.description || s.tags?.length || s.genres.length ? (
        <View className="gap-4">
          {s.description ? (
            <View className="items-start gap-1">
              <Text numberOfLines={expanded || !long ? undefined : 6} testID="series-description" className="leading-[26px]">
                {s.description}
              </Text>
              {long ? <Button variant="link" size="sm" title={expanded ? t('Show less') : t('Show more')} onPress={() => setExpanded(!expanded)} /> : null}
            </View>
          ) : null}
          <Tags tags={s.tags} genres={s.genres} />
        </View>
      ) : (
        <Text variant="muted">{t('No description yet.')}</Text>
      )}
      {pending ? (
        <View className="flex-row items-center gap-2">
          <Loader />
          <Text variant="caption" className="text-muted-foreground">{t('Looking up artwork, cast and tags')}</Text>
        </View>
      ) : null}

      <SeriesLists key={s.id} seriesId={s.id} title={s.title} rating={s.my_rating} />

      {keep.supported ? (
        <View className="flex-row items-center gap-4 rounded-lg border border-border bg-card px-4 py-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text variant="ui-strong">{t('Keep on this device')}</Text>
            <Text variant="caption" className="text-muted-foreground">
              {keep.kept ? t('New chapters are saved as they arrive.') : t('Save new chapters as they arrive.')}
              {keep.saved ? t(' {saved} saved, {formatBytes}.', { saved: keep.saved, formatBytes: formatBytes(keep.bytes) }) : ''}
            </Text>
          </View>
          <Switch testID="keep-on-device" label={t('Keep on this device')} value={keep.kept} onValueChange={keep.onChange} />
        </View>
      ) : null}

      {s.books?.length ? (
        <Section title={otherFormats(s.books)}>
          <View testID="also-as">
            <Strip>
              {s.books.map((b) => (
                <BookTile key={b.id} b={b} width={104} />
              ))}
            </Strip>
          </View>
        </Section>
      ) : null}

      {wide && cast.length && hasStaff ? (
        <View className="flex-row gap-10">
          <View className="min-w-0 flex-[3]">
            <People title={t('Cast')} people={cast} testID="characters" />
          </View>
          <View className="min-w-0 flex-[2]">{staffRow}</View>
        </View>
      ) : (
        <>
          <People title={t('Cast')} people={cast} testID="characters" />
          {staffRow}
        </>
      )}
      <Related relations={s.relations} />
      <Links links={s.links} />
      {facts.length ? (
        <Section title={t('Details')}>
          <View testID="series-details">
            {facts.map((f) => (
              <Fact key={f.label} label={f.label} value={f.value} people={f.people} wide={wide}>
                {f.label === 'Also known as' && alt.length > ALT_SHOWN ? (
                  <Button
                    testID="more-titles"
                    variant="link"
                    size="sm"
                    title={allAlt ? t('Fewer titles') : tn('{n} more titles', alt.length - ALT_SHOWN)}
                    onPress={() => setAllAlt(!allAlt)}
                    className="h-7 self-start px-0"
                  />
                ) : null}
              </Fact>
            ))}
          </View>
        </Section>
      ) : null}
    </View>
  );
}
