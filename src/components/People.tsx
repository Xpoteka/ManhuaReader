/**
 * People and companies (1.8.0): their picture (or their initials on a stock in tone), a row in a list,
 * and the strip of matches in the Library's search. Tapping one opens their page (people/[id]).
 */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { PersonBrief } from '@/lib/api';
import { initialsOf, rolesLine } from '@/lib/people';
import { useSession } from '@/lib/session';
import { stockFor, useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';
import { Tone } from './ui/tone';

export const personHref = (id: number) => ({ pathname: '/people/[id]' as const, params: { id: String(id) } });

/**
 * A person's picture, 4:5; a company's mark, square. Without a picture: their initials on a stock in tone
 * (a company's in the display face), so a row of people without pictures still tells them apart.
 */
export function PersonPicture({
  person,
  size,
  round,
  className,
}: {
  person: Pick<PersonBrief, 'id' | 'name' | 'kind' | 'image'>;
  /** Width in points; the height follows (4:5, or square for companies and `round`). */
  size: number;
  round?: boolean;
  className?: string;
}) {
  const { client } = useSession();
  const c = useColors();
  const [failed, setFailed] = useState(false);
  const square = round || person.kind === 'company';
  const height = square ? size : Math.round(size * 1.25);
  const showImage = !!person.image && !!client && !failed;
  return (
    <View
      className={cn('items-center justify-center overflow-hidden border-rule border-keyline', round ? 'rounded-full' : 'rounded-md', className)}
      style={{ width: size, height, backgroundColor: c.stock[stockFor(person.name)] }}>
      <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
      {showImage ? (
        <Image
          source={{ uri: client!.imageUrl(person.image!), cacheKey: client!.url(person.image!) }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text
          className={cn('text-stock-foreground', person.kind === 'company' ? 'font-display' : 'font-heading')}
          style={{ fontSize: Math.max(11, Math.round(size / 3.2)), lineHeight: Math.max(14, Math.round(size / 2.4)) }}>
          {initialsOf(person.name)}
        </Text>
      )}
    </View>
  );
}

/** One person in a list: picture, name, roles, how many series here. */
export function PersonRow({ p, testID }: { p: PersonBrief; testID?: string }) {
  return (
    <Pressable
      testID={testID ?? `person-${p.id}`}
      role="link"
      accessibilityLabel={`${p.name}, ${rolesLine(p)}`}
      onPress={() => router.push(personHref(p.id))}
      className={cn(
        'min-h-[64px] flex-row items-center gap-3 border-b-hairline border-border py-2.5 active:bg-accent',
        Platform.select({ web: 'cursor-pointer hover:bg-accent' }),
      )}>
      <PersonPicture person={p} size={44} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="ui-strong" numberOfLines={1}>
          {p.name}
          {p.native && p.native !== p.name ? (
            <Text variant="ui" className="text-muted-foreground">
              {'  '}
              {p.native}
            </Text>
          ) : null}
        </Text>
        <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
          {rolesLine(p)}
        </Text>
      </View>
      <Text variant="caption" className="text-muted-foreground">
        {p.works} series
      </Text>
      <Icon name="chevron" size={14} className="text-muted-foreground" />
    </Pressable>
  );
}

/** The people the Library's search found: a row of pictures, and "See all" when there are more. */
export function PeopleStrip({ people, total, query }: { people: PersonBrief[]; total: number; query: string }) {
  if (!people.length) return null;
  return (
    <View className="gap-2" testID="search-people">
      <View className="flex-row items-center justify-between">
        <Text variant="caption-strong" className="text-muted-foreground">
          {total === 1 ? 'One person or company' : `${total} people and companies`}
        </Text>
        <Button
          testID="search-people-all"
          variant="link"
          size="sm"
          title={total > people.length ? `See all ${total}` : 'Open the list'}
          onPress={() => router.push({ pathname: '/people', params: { q: query } })}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3 pr-4">
        {people.map((p) => (
          <Pressable
            key={p.id}
            testID={`search-person-${p.id}`}
            role="link"
            onPress={() => router.push(personHref(p.id))}
            className={cn('w-[72px] items-center gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
            <PersonPicture person={p} size={56} round />
            <View className="items-center">
              <Text variant="caption-strong" numberOfLines={2} className="text-center">
                {p.name}
              </Text>
              <Text variant="caption" numberOfLines={1} className="text-center text-muted-foreground">
                {p.kind === 'company' ? 'Publisher' : p.author && p.artist ? 'Story, art' : p.author ? 'Story' : p.artist ? 'Art' : (p.roles[0] ?? '')}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
