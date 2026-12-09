/**
 * The app's search (1.10.0), opened from the navigation on every main screen. On phones the field sits at
 * the bottom where the tab bar was (the tab bar steps aside while searching) and the results grow above
 * it; on wide screens the field is at the top. Finds manhua, books and audiobooks by title (books also by
 * author, narrator and series), and through the server's search series by other titles, people and tags.
 * Nothing found: ask for it.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { memo, type ReactNode, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookCover } from '@/components/books/BookTile';
import { MiniPlayerCard } from '@/components/books/MiniPlayer';
import { Cover } from '@/components/Cover';
import { SectionTitle } from '@/components/PageHeader';
import { PeopleStrip } from '@/components/People';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { FilterChip } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { BookCard, SearchResult } from '@/lib/api';
import { bookSubtitle, formatLabel } from '@/lib/books';
import { WIDE_SCREEN } from '@/lib/layout';
import { cardSubtitle, type LibraryCard, MEDIA, type MediaKind, mixCards } from '@/lib/library';
import { libraryHref } from '@/lib/links';
import { useMe } from '@/lib/me';
import { type Found, searchCards, searchIndex, showAllHref } from '@/lib/search';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { cn } from '@/lib/utils';

/** How many of each media show before "Show all". */
const FIRST = 6;

export default function Search() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const { client } = useSession();
  const { me, adultKey } = useMe();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const [server, setServer] = useState<{ q: string; result: SearchResult } | null>(null);
  const hasBooks = !!(me?.books?.ebooks || me?.books?.audiobooks);
  const series = useApi(`library-${adultKey}`, (c) => c.library('server'));
  const books = useApi(`books-${adultKey}-${hasBooks}`, (c) => (hasBooks ? c.books(undefined, 'server') : Promise.resolve([] as BookCard[])));
  const canAsk = !!me?.scraper || !!me?.chaptarr;
  // the field answers each key at once; the results follow when the phone has a moment (1.11.0)
  const query = useDeferredValue(q.trim());

  // The server also finds series by other titles, people and tags: asked a moment after typing stops.
  useEffect(() => {
    if (!client || query.length < 2) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      client
        .search(query, ctl.signal)
        .then((result) => setServer({ q: query, result }))
        .catch(() => {}); // older servers have no search: titles still work
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [client, query]);

  const all = useMemo(() => searchIndex(mixCards(series.data ?? [], books.data ?? [])), [series.data, books.data]);
  const extra = server && server.q === query ? server.result : null;
  const groups = useMemo(() => searchCards(all, query, extra), [all, query, extra]);
  const total = groups.comics.length + groups.ebook.length + groups.audiobook.length;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const showAll = (kind: MediaKind) => router.navigate(showAllHref(query, kind));

  const field = (
    <View className="flex-row items-center gap-2">
      <Input
        testID="app-search"
        icon="search"
        autoFocus
        value={q}
        onChangeText={setQ}
        placeholder={hasBooks ? 'Search manhua, books, people' : 'Search manhua, people, tags'}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        containerClassName="min-w-0 flex-1"
        className="rounded-full bg-background"
        accessibilityLabel="Search"
      />
      <IconButton testID="search-close" icon="close" label="Close the search" variant="outline" className="rounded-full" onPress={close} />
    </View>
  );

  let body: ReactNode;
  if (!query) {
    body = (
      <View className="gap-1 py-10" testID="search-hint">
        <Text variant="subheading" className="text-center">
          Search everything
        </Text>
        <Text variant="muted" className="text-center">
          {hasBooks ? 'Titles, authors, people and tags, in manhua, books and audiobooks.' : 'Titles, other titles, people and tags.'}
        </Text>
      </View>
    );
  } else if (series.error && !series.data) {
    body = (
      <Text variant="muted" className="py-10 text-center">
        The server did not answer. {series.error}
      </Text>
    );
  } else {
    const people = extra?.people ?? [];
    const tags = (extra?.tags ?? []).slice(0, 12);
    body = (
      <View className="gap-6" testID="search-results">
        {MEDIA.map((m) =>
          groups[m.value].length ? (
            <View key={m.value} className="gap-1" testID={`search-${m.value}`}>
              <SectionTitle
                title={m.label}
                right={
                  groups[m.value].length > FIRST ? (
                    <Button
                      testID={`search-all-${m.value}`}
                      variant="link"
                      size="sm"
                      title={`Show all ${groups[m.value].length}`}
                      onPress={() => showAll(m.value)}
                    />
                  ) : (
                    String(groups[m.value].length)
                  )
                }
              />
              {groups[m.value].slice(0, FIRST).map((f) => (
                <ResultRow key={`${m.value}-${f.card.id}`} f={f} />
              ))}
            </View>
          ) : null,
        )}
        {people.length ? <PeopleStrip people={people} total={extra?.people_total ?? people.length} query={query} /> : null}
        {tags.length ? (
          <View className="gap-2" testID="search-tags">
            <Text variant="caption-strong" className="text-muted-foreground">
              Tags
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {tags.map((t) => (
                <FilterChip
                  key={t.name}
                  testID={`search-tag-${t.name}`}
                  icon="filter"
                  label={`${t.name} ${t.count}`}
                  onPress={() => router.navigate(libraryHref({ scope: 'server', tag: t.name }))}
                />
              ))}
            </View>
          </View>
        ) : null}
        {!total && !people.length && !tags.length ? (
          <View className="gap-1 py-6" testID="search-nothing">
            <Text variant="subheading" className="text-center">
              Nothing found
            </Text>
            <Text variant="muted" className="text-center">
              {canAsk ? `Nothing here is called “${query}”. Ask for it, and it downloads into the library.` : `Nothing here is called “${query}”.`}
            </Text>
          </View>
        ) : null}
        {canAsk ? (
          <Button
            testID="search-ask"
            icon="plus"
            variant={total ? 'outline' : 'default'}
            title={`Ask for “${query}”`}
            className="self-center"
            onPress={() => router.push({ pathname: '/requests', params: { q: query } })}
          />
        ) : null}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      {wide ? (
        <View className="mx-auto w-full max-w-[760px] px-6" style={{ paddingTop: insets.top + 24 }}>
          {field}
        </View>
      ) : null}
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingTop: wide ? 20 : insets.top + 20, paddingBottom: 20 }}>
        <View className={cn('mx-auto w-full max-w-[760px]', wide ? 'px-6' : 'px-4')}>{body}</View>
      </ScrollView>
      {!wide ? (
        <View
          className="gap-2.5 border-t-hairline border-border bg-background px-3 pt-2.5"
          style={{ paddingBottom: Math.max(insets.bottom, 12), paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }}>
          {/* the audiobook that is playing stays at hand here too: above the field, so the keyboard lifts both */}
          <MiniPlayerCard testID="mini-player-search" />
          {field}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

/** One thing found: its cover, its title, and why it was found or what it is. */
const ResultRow = memo(function ResultRow({ f }: { f: Found }) {
  const s: LibraryCard = f.card;
  const b = s.book;
  const line = b ? [f.why ?? bookSubtitle(b), b.kind === 'audiobook' ? null : formatLabel(b)].filter(Boolean).join(', ') : (f.why ?? cardSubtitle(s));
  return (
    <Pressable
      testID={b ? `search-book-${b.id}` : `search-series-${s.id}`}
      role="link"
      accessibilityLabel={s.title}
      onPress={() => router.push(b ? `/book/${b.id}` : `/series/${s.id}`)}
      className={cn('flex-row items-center gap-3 rounded-md py-1.5 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
      <View style={{ width: 40 }}>{b ? <BookCover b={b} small /> : <Cover seriesId={s.id} poster={s.poster} title={s.title} small />}</View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="ui-strong" numberOfLines={1}>
          {s.title}
        </Text>
        <Text variant="caption" numberOfLines={1} className="text-muted-foreground">
          {line}
        </Text>
      </View>
      {s.in_library ? <Icon name="check" size={16} className="text-muted-foreground" /> : null}
      <Icon name="chevron" size={14} className="text-muted-foreground" />
    </Pressable>
  );
});
