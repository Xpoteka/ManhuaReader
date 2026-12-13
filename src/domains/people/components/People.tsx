/**
 * People and companies (1.9.0): their picture (or their initials on a stock in tone), a row in a list,
 * and the strip of matches in the Library's search. Tapping one opens their page (people/[id]).
 */
import { router } from 'expo-router';
import { memo } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';

import type { PersonBrief } from '../model/types';
import { initialsOf, rolesLine } from '../model/people';
import { useSession } from '@/shared/session/session';
import { stockFor, useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';
import { rememberPerson, warmPerson } from '../services/warm';

import { Picture, useGone } from '@/shared/ui/molecules/Picture';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';
import { t, tn } from '@/shared/i18n/i18n';

export const personHref = (id: number) => ({ pathname: '/people/[id]' as const, params: { id: String(id) } });

/**
 * Props of something that opens a person's page (1.13.0): their page is fetched the moment a finger or a
 * pointer lands on it, before the tap is over, and what is known of them here (name, picture, roles) is
 * kept, so the page opens on that at once.
 */
export function usePersonLink(p: PersonBrief | null | undefined): { onPress: () => void; onPressIn: () => void; onHoverIn: () => void } {
  const { client } = useSession();
  const id = p?.id;
  const warm = () => {
    if (p) rememberPerson(client, p);
    if (id !== undefined) warmPerson(client, id);
  };
  return {
    onPressIn: warm,
    onHoverIn: warm,
    onPress: () => {
      if (id === undefined) return;
      warm();
      router.push(personHref(id));
    },
  };
}

/**
 * A person's picture, 4:5; a company's mark, square. Without a picture: their initials on a stock in tone
 * (a company's in the display face), so a row of people without pictures still tells them apart.
 */
export function PersonPicture({
  person,
  size,
  round,
  className,
  priority,
}: {
  person: Pick<PersonBrief, 'id' | 'name' | 'kind' | 'image'>;
  /** Width in points; the height follows (4:5, or square for companies and `round`). */
  size: number;
  round?: boolean;
  className?: string;
  /** The portrait that leads their page: loaded before the rest, the small copy shown meanwhile. */
  priority?: 'high';
}) {
  const { client } = useSession();
  const c = useColors();
  // a picture that could not be loaded (a new one, found by a later look-up, gets its own try)
  const [gone, onGone] = useGone(person.image);
  const square = round || person.kind === 'company';
  const height = square ? size : Math.round(size * 1.25);
  const showImage = !!person.image && !!client && !gone;
  return (
    <View
      className={cn('items-center justify-center overflow-hidden border-rule border-keyline', round ? 'rounded-full' : 'rounded-md', className)}
      style={{ width: size, height, backgroundColor: c.stock[stockFor(person.name)] }}>
      {showImage ? (
        <Picture path={person.image!} width={size} preview={priority === 'high'} priority={priority} onGone={onGone} />
      ) : (
        <>
          <Tone color={c.text} radius={1.1} style={{ opacity: 0.16 }} />
          <Text
            className={cn('text-stock-foreground', person.kind === 'company' ? 'font-display' : 'font-heading')}
            style={{ fontSize: Math.max(11, Math.round(size / 3.2)), lineHeight: Math.max(14, Math.round(size / 2.4)) }}>
            {initialsOf(person.name)}
          </Text>
        </>
      )}
    </View>
  );
}

/** One person in a list: picture, name, roles, how many series here. */
export const PersonRow = memo(function PersonRow({ p, testID }: { p: PersonBrief; testID?: string }) {
  const link = usePersonLink(p);
  return (
    <Pressable
      testID={testID ?? `person-${p.id}`}
      role="link"
      accessibilityLabel={`${p.name}, ${rolesLine(p)}`}
      {...link}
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
      <Text variant="caption" className="text-muted-foreground">{tn('{n} series', p.works)}</Text>
      <Icon name="chevron" size={14} className="text-muted-foreground" />
    </Pressable>
  );
});

/** The people the Library's search found: a row of pictures, and "See all" when there are more. */
export function PeopleStrip({ people, total, query }: { people: PersonBrief[]; total: number; query: string }) {
  if (!people.length) return null;
  return (
    <View className="gap-2" testID="search-people">
      <View className="flex-row items-center justify-between">
        <Text variant="caption-strong" className="text-muted-foreground">
          {total === 1 ? t('One person or company') : tn('{n} people and companies', total)}
        </Text>
        <Button
          testID="search-people-all"
          variant="link"
          size="sm"
          title={total > people.length ? t('See all {total}', { total }) : t('Open the list')}
          onPress={() => router.push({ pathname: '/people', params: { q: query } })}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3 pr-4">
        {people.map((p) => (
          <StripPerson key={p.id} p={p} />
        ))}
      </ScrollView>
    </View>
  );
}

function StripPerson({ p }: { p: PersonBrief }) {
  const link = usePersonLink(p);
  return (
    <Pressable testID={`search-person-${p.id}`} role="link" {...link} className={cn('w-[72px] items-center gap-1.5', Platform.select({ web: 'cursor-pointer' }))}>
      <PersonPicture person={p} size={56} round />
      <View className="items-center">
        <Text variant="caption-strong" numberOfLines={2} className="text-center">
          {p.name}
        </Text>
        <Text variant="caption" numberOfLines={1} className="text-center text-muted-foreground">
          {p.kind === 'company' ? t('Publisher') : p.author && p.artist ? t('Story, art') : p.author ? t('Story') : p.artist ? t('Art') : (p.roles[0] ?? '')}
        </Text>
      </View>
    </Pressable>
  );
}
