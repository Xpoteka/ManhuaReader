/** Rich metadata on the series page (ManhuaScraper 2.2.0+): tags, cast, staff, related series, links. */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ExternalLink as ExternalLinkIcon, Eye, EyeOff, User } from 'lucide-react-native';
import { ReactNode, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { ExternalLink, Person, Relation, Tag } from '@/lib/api';
import { relationLabel, spoilerCount, visibleTags } from '@/lib/metadata';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

import { Badge } from './ui/badge';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="h4">{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

function ApiImage({ path, className, rounded }: { path: string | null; className?: string; rounded?: boolean }) {
  const { client } = useSession();
  const [failed, setFailed] = useState(false);
  return (
    <View className={cn('items-center justify-center overflow-hidden bg-muted', rounded && 'rounded-full', className)}>
      {path && client && !failed ? (
        <Image
          source={{ uri: client.imageUrl(path), cacheKey: client.url(path) }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon as={User} size={20} className="text-muted-foreground/60" />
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
        <Badge key={g} variant="secondary" label={g} className="px-2.5 py-1" />
      ))}
      {shown.map((t) => (
        <Badge key={t.name} variant={t.spoiler ? 'destructive' : 'secondary'} className="px-2.5 py-1">
          <Text>{t.name}</Text>
          {t.rank != null ? <Text className="font-normal opacity-60">{t.rank}%</Text> : null}
        </Badge>
      ))}
      {hidden ? (
        <Pressable
          testID="toggle-spoilers"
          role="button"
          onPress={() => setSpoilers(!spoilers)}
          className="h-7 flex-row items-center gap-1 rounded-full px-2.5 active:bg-accent">
          <Icon as={spoilers ? EyeOff : Eye} size={13} className="text-muted-foreground" />
          <Text className="text-xs font-medium text-muted-foreground">
            {spoilers ? 'Hide spoilers' : `${hidden} spoiler ${hidden === 1 ? 'tag' : 'tags'}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Characters or staff: round portraits in a row. */
export function People({ title, people, testID }: { title: string; people: { name: string; sub: string | null; person: Person }[]; testID?: string }) {
  if (!people.length) return null;
  return (
    <Section title={title}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3 pr-4" testID={testID}>
        {people.slice(0, 24).map(({ name, sub, person }) => (
          <Pressable
            key={`${name}-${sub}`}
            onPress={() => open(person.url)}
            disabled={!person.url}
            className={cn('w-[88px] items-center gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <ApiImage path={person.image} rounded className="h-16 w-16 border border-border" />
            <Text numberOfLines={2} className="text-center text-xs font-semibold leading-tight">
              {name}
            </Text>
            {sub ? (
              <Text numberOfLines={1} className="text-center text-[11px] text-muted-foreground">
                {sub}
              </Text>
            ) : null}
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3 pr-4" testID="relations">
        {relations.map((r, i) => (
          <Pressable
            key={`${r.title}-${i}`}
            onPress={() => (r.series_id ? router.push(`/series/${r.series_id}`) : open(r.url))}
            className={cn('w-[112px] gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <View>
              <ApiImage path={r.image} className="aspect-[2/3] w-full rounded-lg border border-border" />
              {r.series_id ? <Badge variant="default" label="In app" className="absolute bottom-1.5 left-1.5" /> : null}
            </View>
            <Text className="text-[11px] font-semibold uppercase tracking-wide text-primary">{relationLabel(r)}</Text>
            <Text numberOfLines={2} className="text-xs font-medium leading-tight">
              {r.title}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </Section>
  );
}

export function Links({ links }: { links?: ExternalLink[] }) {
  if (!links?.length) return null;
  return (
    <Section title="Links">
      <View className="flex-row flex-wrap gap-2">
        {links.map((l) => (
          <Pressable
            key={l.url}
            role="link"
            onPress={() => open(l.url)}
            className={cn(
              'h-8 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 active:bg-accent',
              Platform.select({ web: 'transition-colors hover:bg-accent' }),
            )}>
            <Text className="text-sm font-medium">{l.site}</Text>
            <Icon as={ExternalLinkIcon} size={13} className="text-muted-foreground" />
          </Pressable>
        ))}
      </View>
    </Section>
  );
}
