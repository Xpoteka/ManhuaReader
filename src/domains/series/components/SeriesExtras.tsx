/** Rich metadata on the series page: tags as outline Badges, Cast as 4:5 panels, related series, links. */
import { router } from 'expo-router';
import { ReactNode, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, View } from 'react-native';

import type { ExternalLink, Person, Relation, Tag } from '../model/types';
import type { SeriesCredit } from '@/domains/people/model/types';
import { libraryHref } from '@/domains/library/model/links';
import { relationLabel, spoilerCount, visibleTags } from '../model/metadata';
import { useSession } from '@/shared/session/session';
import { stockFor, useColors } from '@/shared/lib/theme';
import { oneOfEach } from '@/shared/lib/genres';
import { cn } from '@/shared/lib/utils';

import { BlankCover } from './Cover';
import { PersonPicture, usePersonLink } from '@/domains/people/components/People';
import { Picture, useGone } from '@/shared/ui/molecules/Picture';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';
import { t, tn } from '@/shared/i18n/i18n';

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="heading">{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

/** An image from the API on a stock in tone (the stock shows while it loads, or when there is none). */
function ApiImage({ path, seed, width, className }: { path: string | null; seed: string; width: number; className?: string }) {
  const { client } = useSession();
  const c = useColors();
  const [gone, onGone] = useGone(path);
  const showImage = Boolean(path && client && !gone);
  return (
    <View className={cn('items-center justify-center overflow-hidden border-rule border-keyline', className)} style={{ backgroundColor: c.stock[stockFor(seed)] }}>
      {showImage ? (
        <Picture path={path!} width={width} onGone={onGone} />
      ) : (
        <>
          <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
          <Icon name="user" size={22} className="text-stock-foreground opacity-50" />
        </>
      )}
    </View>
  );
}

const open = (url: string | null) => {
  if (url) void Linking.openURL(url);
};

/** Everything on the server with this tag: the Library, Everything, only this tag filtered. */
const openTag = (name: string) => router.push(libraryHref({ scope: 'server', tag: name, q: '' }));

/** A tag that opens the Library filtered to it. */
function TagLink({ name, children, label }: { name: string; children: ReactNode; label?: string }) {
  return (
    <Pressable
      testID={`tag-${name}`}
      role="link"
      accessibilityLabel={label ?? t('Everything tagged {name}', { name: t(name) })}
      onPress={() => openTag(name)}
      className={cn('rounded-sm active:opacity-60', Platform.select({ web: 'cursor-pointer hover:opacity-70' }))}>
      {children}
    </Pressable>
  );
}

export function Tags({ tags, genres }: { tags?: Tag[]; genres: string[] }) {
  const [spoilers, setSpoilers] = useState(false);
  const shown = visibleTags(tags, spoilers, spoilers ? undefined : 18);
  const hidden = spoilerCount(tags);
  if (!shown.length && !genres.length) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-1.5" testID="tags">
      {(shown.length ? [] : oneOfEach(genres)).map((g) => (
        <TagLink key={g} name={g}>
          <Badge label={t(g)} />
        </TagLink>
      ))}
      {shown.map((tag) => (
        <TagLink key={tag.name} name={tag.name}>
          <Badge variant={tag.spoiler ? 'destructive' : 'outline'}>
            <Text>{t(tag.name)}</Text>
            {tag.rank != null ? <Text className="font-sans text-muted-foreground">{tag.rank}%</Text> : null}
          </Badge>
        </TagLink>
      ))}
      {hidden ? (
        <Button
          testID="toggle-spoilers"
          variant="link"
          size="sm"
          title={spoilers ? t('Hide spoilers') : tn('{n} spoiler tags', hidden)}
          onPress={() => setSpoilers(!spoilers)}
          className="ml-1 h-[22px]"
        />
      ) : null}
    </View>
  );
}

/** Cast or staff: 4:5 panels in a row. */
export function People({ title, people, testID }: { title: string; people: { name: string; sub: string | null; person: Person }[]; testID?: string }) {
  if (!people.length) return null;
  return (
    <Section title={title}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pr-4" testID={testID}>
        {people.slice(0, 24).map(({ name, sub, person }) => (
          <Pressable
            key={`${name}-${sub}`}
            onPress={() => open(person.url)}
            disabled={!person.url}
            className={cn('w-[76px] gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <ApiImage path={person.image} seed={name} width={76} className="aspect-[4/5] w-full rounded-md" />
            <View>
              <Text numberOfLines={2} variant="caption-strong">
                {name}
              </Text>
              {sub ? (
                <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                  {sub}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </Section>
  );
}

/** Staff with their own pages (1.9.0): 4:5 pictures, or initials, that open the person's page. */
export function Credits({ title, people, testID }: { title: string; people: SeriesCredit[]; testID?: string }) {
  if (!people.length) return null;
  return (
    <Section
      title={title}
      right={<Button testID="all-people" variant="link" size="sm" title={t('All people')} onPress={() => router.push('/people')} className="h-[26px]" />}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pr-4" testID={testID}>
        {people.slice(0, 30).map((p) => (
          <Credit key={p.id} p={p} />
        ))}
      </ScrollView>
    </Section>
  );
}

/** One of the staff: their page is fetched when a finger lands on them (People.tsx). */
function Credit({ p }: { p: SeriesCredit }) {
  const link = usePersonLink(p);
  return (
    <Pressable
      testID={`credit-${p.id}`}
      role="link"
      accessibilityLabel={`${p.name}, ${p.credited.join(', ')}`}
      {...link}
      className={cn('w-[76px] gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
      <PersonPicture person={p} size={76} />
      <View>
        <Text numberOfLines={2} variant="caption-strong">
          {p.name}
        </Text>
        <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
          {p.credited.join(', ')}
        </Text>
      </View>
    </Pressable>
  );
}

export function Related({ relations }: { relations?: Relation[] }) {
  if (!relations?.length) return null;
  return (
    <Section title={t('Related')}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pr-4" testID="relations">
        {relations.map((r, i) => (
          <Pressable
            key={`${r.title}-${i}`}
            onPress={() => (r.series_id ? router.push(`/series/${r.series_id}`) : open(r.url))}
            className={cn('w-[100px] gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <RelatedThumb path={r.image} seed={i + (r.title?.length ?? 0)} title={r.title ?? undefined} />
            <View>
              <Text numberOfLines={2} variant="caption-strong">
                {r.title}
              </Text>
              <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                {relationLabel(r)}
                {r.series_id ? t(', on this server') : ''}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </Section>
  );
}

function RelatedThumb({ path, seed, title }: { path: string | null; seed: number; title?: string }) {
  const [gone, onGone] = useGone(path);
  const showImage = Boolean(path && !gone);
  return (
    <View className="aspect-[2/3] w-full overflow-hidden rounded-md border-rule border-keyline">
      <BlankCover seriesId={seed} title={title} plain={showImage} />
      {showImage ? <Picture path={path!} width={100} onGone={onGone} /> : null}
    </View>
  );
}

export function Links({ links }: { links?: ExternalLink[] }) {
  if (!links?.length) return null;
  return (
    <Section title={t('Links')}>
      <View className="flex-row flex-wrap gap-2">
        {links.map((l) => (
          <Button key={l.url} variant="outline" size="sm" role="link" onPress={() => open(l.url)}>
            <Text>{l.site}</Text>
            <Icon name="external" size={14} />
          </Button>
        ))}
      </View>
    </Section>
  );
}
