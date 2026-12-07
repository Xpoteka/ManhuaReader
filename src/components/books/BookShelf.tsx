/**
 * The Library's books and audiobooks (1.4.0): My library or everything on the server, a search, five sorts
 * kept on this device, the Seal to put a book on the shelf. The switch between manhua, books and
 * audiobooks comes from the Library screen.
 */
import { type ReactNode, useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, View } from 'react-native';

import { host, useTabBarSpace } from '@/components/AppNav';
import { AdultChip } from '@/components/AdultSwitch';
import { PageHeader } from '@/components/PageHeader';
import { Refresh } from '@/components/Refresh';
import { SheetFrame } from '@/components/Sheet';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Balloon, useToast } from '@/components/ui/balloon';
import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { SealMark } from '@/components/ui/seal';
import { Text } from '@/components/ui/text';
import type { BookCard, BookKind } from '@/lib/api';
import { BOOK_SORTS, type BookSort, searchBooks, sortBooks } from '@/lib/books';
import { useMe } from '@/lib/me';
import { usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { useShelfGrid } from '@/lib/useShelfGrid';
import { cn } from '@/lib/utils';

import { BookTile } from './BookTile';

type Scope = 'mine' | 'server';

const WORDS: Record<BookKind, { one: string; many: string; empty: string }> = {
  ebook: { one: 'book', many: 'books', empty: 'Books show up here once they are in a books folder on the server.' },
  audiobook: { one: 'audiobook', many: 'audiobooks', empty: 'Audiobooks show up here once they are in a books folder on the server.' },
};

export function BookShelf({ kind, kindSwitch }: { kind: BookKind; kindSwitch: ReactNode }) {
  const { account, client } = useSession();
  const { adultKey } = useMe();
  const { prefs, update } = usePrefs();
  const grid = useShelfGrid();
  const barSpace = useTabBarSpace();
  const [toast, say] = useToast();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Scope | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const { data, error, loading, refreshing, reload, setData } = useApi(`books-${kind}-${adultKey}`, (c) => c.books(kind, 'server'));
  const { sort, reverse } = prefs.bookSort;
  const words = WORDS[kind];

  const all = useMemo(() => data ?? [], [data]);
  const shelfCount = all.filter((b) => b.in_library).length;
  const scope: Scope = picked ?? (shelfCount > 0 ? 'mine' : 'server');
  const shown = useMemo(() => {
    const pool = scope === 'mine' ? all.filter((b) => b.in_library) : all;
    const list = sortBooks(searchBooks(pool, query), sort);
    return reverse ? list.reverse() : list;
  }, [all, scope, query, sort, reverse]);

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;

  const setIn = (id: number, want: boolean) => setData((cur) => (cur ? cur.map((b) => (b.id === id ? { ...b, in_library: want } : b)) : cur));
  async function toggle(b: BookCard) {
    if (!client) return;
    const want = !b.in_library;
    setIn(b.id, want);
    setPending(b.id);
    try {
      await client.setBookInLibrary(b.id, want);
      say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
    } catch {
      setIn(b.id, !want);
      say('That did not work. Try again.');
    } finally {
      setPending(null);
    }
  }

  const where = grid.wide ? host(account?.server) || 'the server' : 'the server';
  const line = `${shelfCount} on your shelf, ${all.length} ${all.length === 1 ? words.one : words.many} on ${where}`;
  const sortNow = BOOK_SORTS.find((o) => o.value === sort) ?? BOOK_SORTS[0];
  const search = <Input testID="search" icon="search" value={query} onChangeText={setQuery} placeholder={`Search ${words.many}`} autoCorrect={false} />;

  const header = (
    <View className="gap-3 pb-4">
      <PageHeader
        title="Library"
        testID="page-title"
        description={line}
        className="pb-0"
        right={grid.wide ? <View style={{ width: 300 }}>{search}</View> : null}
      />
      {kindSwitch}
      {!grid.wide ? search : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Segmented
          label="Which library"
          value={scope}
          onChange={setPicked}
          options={[
            { value: 'mine', label: 'My library', testID: 'scope-mine' },
            { value: 'server', label: 'Everything', testID: 'scope-server' },
          ]}
        />
        <View className="flex-1" />
        <View className="flex-row items-center">
          <Button
            variant="ghost"
            size="sm"
            icon="sort-az"
            title={sortNow.label}
            testID="book-sort"
            onPress={() => setSortOpen(true)}
            accessibilityLabel={`Sort: ${sortNow.label}`}
          />
          <IconButton
            testID="sort-direction"
            icon={reverse ? 'sort-up' : 'sort-down'}
            label={reverse ? 'Sorted the other way round' : 'Turn the order round'}
            onPress={() => update({ bookSort: { sort, reverse: !reverse } })}
          />
        </View>
        <AdultChip />
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList
        key={grid.cols}
        testID="book-library"
        className="flex-1"
        onLayout={(e) => grid.onLayout(e.nativeEvent.layout.width)}
        data={shown}
        numColumns={grid.cols}
        keyExtractor={(b) => String(b.id)}
        contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: barSpace + 40 }}
        columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
        ListHeaderComponent={header}
        ListEmptyComponent={
          scope === 'mine' && shelfCount === 0 ? (
            <Empty
              testID="library-empty"
              title={`No ${words.many} on your shelf yet`}
              text={`Add ${words.many} from everything on your server with the seal on their covers.`}>
              <Button testID="empty-browse" title="Show everything" onPress={() => setPicked('server')} />
            </Empty>
          ) : all.length === 0 ? (
            <Empty title={`No ${words.many} yet`} text={words.empty} />
          ) : (
            <Empty testID="no-match" symbol="sweat" stock="tamago" title={`No ${words.many} match`} text="Try another search." />
          )
        }
        renderItem={({ item }) => <BookTile b={item} width={grid.tile} onToggleLibrary={(b) => void toggle(b)} pending={pending === item.id} />}
        refreshControl={<Refresh refreshing={refreshing} onRefresh={() => reload(true)} />}
      />
      <SheetFrame visible={sortOpen} onClose={() => setSortOpen(false)} testID="book-sort-sheet">
        <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">
          Sort by
        </Text>
        {BOOK_SORTS.map((o) => {
          const on = sort === o.value;
          return (
            <Pressable
              key={o.value}
              testID={`book-sort-${o.value}`}
              role="radio"
              aria-checked={on}
              onPress={() => {
                update({ bookSort: { sort: o.value as BookSort, reverse: on ? !reverse : false } });
                setSortOpen(false);
              }}
              className={cn('min-h-12 flex-row items-center gap-3 rounded-md px-3 py-1.5 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
              <Text variant={on ? 'ui-strong' : 'ui'} className="flex-1">
                {o.label}
              </Text>
              {on ? <Icon name={reverse ? 'sort-up' : 'sort-down'} size={18} /> : null}
            </Pressable>
          );
        })}
      </SheetFrame>
      {toast ? (
        <View className="absolute left-4 right-4 items-start" style={{ bottom: barSpace + 16 }} pointerEvents="none">
          <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="library-toast">
            {toast}
          </Balloon>
        </View>
      ) : null}
    </View>
  );
}
