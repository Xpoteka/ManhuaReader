/**
 * The About tab of a series page: what it is about, tags, the reader's rating and lists, "Keep on this
 * device", cast, staff, related series, links and the details. The chapters have their own tab, so this
 * can take the room it needs.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { Links, People, Related, Section, Tags } from '@/components/SeriesExtras';
import { SeriesLists } from '@/components/SeriesLists';
import { Button } from '@/components/ui/button';
import { Loader } from '@/components/ui/loader';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import type { SeriesDetail } from '@/lib/api';
import { mainCastFirst, staffByName } from '@/lib/metadata';
import { formatBytes } from '@/lib/offline-types';

export type Keep = {
  supported: boolean;
  kept: boolean;
  saved: number;
  bytes: number;
  onChange: (v: boolean) => void;
};

/** One fact of the Details list: a label and its value, side by side on wide screens. */
function Fact({ label, value, wide }: { label: string; value: string; wide: boolean }) {
  return (
    <View className={wide ? 'flex-row gap-4 border-b-hairline border-border py-2.5' : 'gap-0.5 border-b-hairline border-border py-2.5'}>
      <Text variant="caption-strong" className={wide ? 'w-40 text-muted-foreground' : 'text-muted-foreground'}>
        {label}
      </Text>
      <Text variant="ui" className="min-w-0 flex-1">
        {value}
      </Text>
    </View>
  );
}

export function SeriesAbout({ s, wide, pending, keep }: { s: SeriesDetail; wide: boolean; pending: boolean; keep: Keep }) {
  const [expanded, setExpanded] = useState(false);
  const cast = mainCastFirst(s.characters).map((p) => ({
    name: p.name,
    sub: p.role,
    person: p,
  }));
  const staffList = staffByName(s.staff);
  const staff = staffList.some((x) => x.person.image)
    ? staffList.map((x) => ({
        name: x.name,
        sub: x.roles.join(', ') || null,
        person: x.person,
      }))
    : [];
  const alt = s.alt_titles.filter((t) => t && t !== s.title);
  const facts: [string, string][] = [];
  if (alt.length) facts.push(['Also known as', alt.join('\n')]);
  if (s.authors.length) facts.push([s.authors.length === 1 ? 'Author' : 'Authors', s.authors.join(', ')]);
  if (s.artists.length) facts.push([s.artists.length === 1 ? 'Artist' : 'Artists', s.artists.join(', ')]);
  const publishers = (s.publishers ?? []).map((p) => p.name).filter(Boolean);
  if (publishers.length) facts.push([publishers.length === 1 ? 'Publisher' : 'Publishers', publishers.join(', ')]);
  if (s.volumes) facts.push(['Volumes', String(s.volumes)]);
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
              {long ? <Button variant="link" size="sm" title={expanded ? 'Show less' : 'Show more'} onPress={() => setExpanded(!expanded)} /> : null}
            </View>
          ) : null}
          <Tags tags={s.tags} genres={s.genres} />
        </View>
      ) : (
        <Text variant="muted">No description yet.</Text>
      )}
      {pending ? (
        <View className="flex-row items-center gap-2">
          <Loader />
          <Text variant="caption" className="text-muted-foreground">
            Looking up artwork, cast and tags
          </Text>
        </View>
      ) : null}

      <SeriesLists key={s.id} seriesId={s.id} title={s.title} rating={s.my_rating} />

      {keep.supported ? (
        <View className="flex-row items-center gap-4 rounded-lg border border-border bg-card px-4 py-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text variant="ui-strong">Keep on this device</Text>
            <Text variant="caption" className="text-muted-foreground">
              {keep.kept ? 'New chapters are saved as they arrive.' : 'Save new chapters as they arrive.'}
              {keep.saved ? ` ${keep.saved} saved, ${formatBytes(keep.bytes)}.` : ''}
            </Text>
          </View>
          <Switch testID="keep-on-device" label="Keep on this device" value={keep.kept} onValueChange={keep.onChange} />
        </View>
      ) : null}

      {wide && cast.length && staff.length ? (
        <View className="flex-row gap-10">
          <View className="min-w-0 flex-[3]">
            <People title="Cast" people={cast} testID="characters" />
          </View>
          <View className="min-w-0 flex-[2]">
            <People title="Staff" people={staff} testID="staff" />
          </View>
        </View>
      ) : (
        <>
          <People title="Cast" people={cast} testID="characters" />
          <People title="Staff" people={staff} testID="staff" />
        </>
      )}
      <Related relations={s.relations} />
      <Links links={s.links} />
      {facts.length ? (
        <Section title="Details">
          <View testID="series-details">
            {facts.map(([label, value]) => (
              <Fact key={label} label={label} value={value} wide={wide} />
            ))}
          </View>
        </Section>
      ) : null}
    </View>
  );
}
