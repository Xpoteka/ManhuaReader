/**
 * People and companies (1.8.0): everyone credited on the series of this server, searchable by name, with
 * filters (authors, artists, other staff, publishers) and two orders (A to Z, most series). The Library's
 * search links here with `?q=`.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, type ListRenderItem, Platform, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PersonRow } from '@/domains/people/components/People';
import { Empty, ErrorView } from '@/shared/ui/organisms/states';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Loader } from '@/shared/ui/atoms/loader';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { PeopleRole, PersonBrief } from '@/domains/people/model/types';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { useSession } from '@/shared/session/session';
import { N_, t, tn, translated } from '@/shared/i18n/i18n';

const ROLES: { value: PeopleRole | null; label: string }[] = translated([
  { value: null, label: N_('Everyone') },
  { value: 'author', label: N_('Authors') },
  { value: 'artist', label: N_('Artists') },
  { value: 'staff', label: N_('Other staff') },
  { value: 'publisher', label: N_('Publishers') },
]);

export default function PeopleScreen() {
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ q?: string; role?: PeopleRole }>();
  const { client, handleError } = useSession();
  const [query, setQuery] = useState(params.q ?? '');
  const [role, setRole] = useState<PeopleRole | null>(params.role ?? null);
  const [sort, setSort] = useState<'name' | 'works'>('works');
  const [result, setResult] = useState<{ key: string; total: number; people: PersonBrief[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${query.trim()}|${role ?? ''}|${sort}`;

  useEffect(() => {
    if (!client) return;
    const q = query.trim();
    let gone = false;
    const t = setTimeout(
      () => {
        client
          .people({ q, role, sort, limit: 500 })
          .then((r) => {
            if (gone) return;
            setResult({ key: `${q}|${role ?? ''}|${sort}`, ...r });
            setError(null);
          })
          .catch((e) => {
            if (!gone) setError(handleError(e));
          });
      },
      q ? 250 : 0,
    );
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [client, query, role, sort, handleError]);

  const wide = width >= 760;
  const pad = wide ? Math.max(32, (width - 760) / 2) : 20;
  const busy = !result || result.key !== key;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));
  const renderPerson = useCallback<ListRenderItem<PersonBrief>>(({ item }) => <PersonRow p={item} />, []);

  if (error && !result) return <ErrorView title={t('The list did not load')} message={error} />;

  const header = (
    <View className="gap-3 pb-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <Text variant="title" testID="people-title">{t('People')}</Text>
          <Text variant="muted" testID="people-count">
            {result ? result.total === 1 ? t('1 match') : tn('{n} people and companies', result.total) : ' '}
          </Text>
        </View>
        {busy ? <Loader /> : null}
      </View>
      <Input testID="people-search" icon="search" value={query} onChangeText={setQuery} placeholder={t('Search people and companies')} autoCorrect={false} />
      <View className="flex-row flex-wrap items-center gap-2">
        {ROLES.map((r) => (
          <FilterChip key={r.label} testID={`people-role-${r.value ?? 'all'}`} label={r.label} active={role === r.value} onPress={() => setRole(r.value)} />
        ))}
        <View className="flex-1" />
        <Button
          testID="people-sort"
          variant="ghost"
          size="sm"
          icon={sort === 'works' ? 'pages' : 'sort-az'}
          title={sort === 'works' ? t('Most series') : t('A to Z')}
          onPress={() => setSort(sort === 'works' ? 'name' : 'works')}
        />
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <View style={{ paddingTop: insets.top }} className="bg-background">
        <View className="h-14 flex-row items-center" style={{ paddingHorizontal: wide ? 20 : 12 }}>
          <IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="people-back" />
        </View>
      </View>
      <FlatList
        testID="people"
        data={result?.people ?? []}
        keyExtractor={(p) => String(p.id)}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: insets.bottom + 48 + miniSpace }}
        keyboardShouldPersistTaps="handled"
        renderItem={renderPerson}
        ListEmptyComponent={
          result && !busy ? (
            <Empty
              testID="people-empty"
              symbol="sweat"
              stock="tamago"
              title={t('Nobody matches')}
              text={query.trim() ? t('Try another name, or another filter.') : t('People show up here once series have their details.')}
            />
          ) : undefined
        }
      />
    </View>
  );
}
