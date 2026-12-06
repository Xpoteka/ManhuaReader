/** Rich metadata on the series page: tags as outline Badges, Cast as 4:5 panels, related series, links. */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ReactNode, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { ExternalLink, Person, Relation, Tag } from '@/lib/api';
import { relationLabel, spoilerCount, visibleTags } from '@/lib/metadata';
import { useSession } from '@/lib/session';
import { stockFor, useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { BlankCover } from './Cover';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';
import { Tone } from './ui/tone';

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
function ApiImage({ path, seed, className }: { path: string | null; seed: string; className?: string }) {
  const { client } = useSession();
  const c = useColors();
  const [failed, setFailed] = useState(false);
  return (
    <View className={cn('items-center justify-center overflow-hidden border-rule border-keyline', className)} style={{ backgroundColor: c.stock[stockFor(seed)] }}>
      <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
      {path && client && !failed ? (
        <Image
          source={{ uri: client.imageUrl(path), cacheKey: client.url(path) }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon name="user" size={22} className="text-stock-foreground opacity-50" />
      )}
    </View>
  );
}

const open = (url: string | null) => {
  if (url) void Linking.openURL(url);
};

export function Tags({ tags, genres }: { tags?: Tag[]; genres: string[] }) {
  const [spoilers, setSpoilers] = useState(false);
  const shown = visibleTags(tags, spoilers, spoilers ? undefined : 18);
  const hidden = spoilerCount(tags);
  if (!shown.length && !genres.length) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-1.5" testID="tags">
      {(shown.length ? [] : genres).map((g) => (
        <Badge key={g} label={g} />
      ))}
      {shown.map((t) => (
        <Badge key={t.name} variant={t.spoiler ? 'destructive' : 'outline'}>
          <Text>{t.name}</Text>
          {t.rank != null ? <Text className="font-sans text-muted-foreground">{t.rank}%</Text> : null}
        </Badge>
      ))}
      {hidden ? (
        <Button
          testID="toggle-spoilers"
          variant="link"
          size="sm"
          title={spoilers ? 'Hide spoilers' : `${hidden} spoiler ${hidden === 1 ? 'tag' : 'tags'}`}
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
            <ApiImage path={person.image} seed={name} className="aspect-[4/5] w-full rounded-md" />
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

export function Related({ relations }: { relations?: Relation[] }) {
  if (!relations?.length) return null;
  return (
    <Section title="Related">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 pr-4" testID="relations">
        {relations.map((r, i) => (
          <Pressable
            key={`${r.title}-${i}`}
            onPress={() => (r.series_id ? router.push(`/series/${r.series_id}`) : open(r.url))}
            className={cn('w-[100px] gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <View className="aspect-[2/3] w-full overflow-hidden rounded-md border-rule border-keyline">
              <BlankCover seriesId={i + (r.title?.length ?? 0)} title={r.title ?? undefined} />
              {r.image ? <RelImage path={r.image} /> : null}
            </View>
            <View>
              <Text numberOfLines={2} variant="caption-strong">
                {r.title}
              </Text>
              <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                {relationLabel(r)}
                {r.series_id ? ', on this server' : ''}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </Section>
  );
}

function RelImage({ path }: { path: string }) {
  const { client } = useSession();
  const [failed, setFailed] = useState(false);
  if (!client || failed) return null;
  return (
    <Image
      source={{ uri: client.imageUrl(path), cacheKey: client.url(path) }}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      transition={150}
      onError={() => setFailed(true)}
    />
  );
}

export function Links({ links }: { links?: ExternalLink[] }) {
  if (!links?.length) return null;
  return (
    <Section title="Links">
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
