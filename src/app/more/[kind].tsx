/**
 * "See more" from a row on Home: the whole list, as a shelf of covers with their Seals. Back returns to Home.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Refresh } from '@/components/Refresh';
import { SeriesTile } from '@/components/SeriesCard';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Balloon, useToast } from '@/components/ui/balloon';
import { IconButton } from '@/components/ui/button';
import { SealMark } from '@/components/ui/seal';
import { Text } from '@/components/ui/text';
import type { SeriesCard } from '@/lib/api';
import { discover, newSeriesOf, readAgain, shortReads } from '@/lib/home';
import { withInLibrary } from '@/lib/library';
import type { MoreKind } from '@/lib/links';
import { useMiniPlayerSpace } from '@/lib/playing';
import { useShelf } from '@/lib/shelf';
import { useShelfGrid } from '@/lib/useShelfGrid';
import { useApi } from '@/lib/useApi';

const KINDS: Record<MoreKind, { title: string; line: string }> = {
  discover: { title: 'Discover', line: 'On your server, closest first to what you read' },
  'new-series': { title: 'New on your server', line: 'Series not on your shelf, the latest arrivals first' },
  'short-reads': { title: 'Short reads', line: 'Under 10 chapters, not started yet' },
  'read-again': { title: 'Read again', line: 'Finished on your shelf, the latest first' },
};

const ALL = 1000;

export function pick(kind: MoreKind, all: SeriesCard[], updates: Parameters<typeof newSeriesOf>[1]): SeriesCard[] {
  const shelf = all.filter((s) => s.in_library);
  switch (kind) {
    case 'discover':
      return discover(all, shelf, ALL);
    case 'new-series':
      return newSeriesOf(all, updates, ALL);
    case 'short-reads':
      return shortReads(
        all.filter((s) => !s.in_library),
        ALL,
      );
    case 'read-again':
      return readAgain(shelf, ALL);
  }
}

export default function More() {
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const params = useLocalSearchParams<{ kind: string }>();
  const kind = (params.kind in KINDS ? params.kind : 'discover') as MoreKind;
  const grid = useShelfGrid(12, false);
  const shelf = useShelf();
  const [toast, say] = useToast();
  const { data, error, loading, refreshing, reload, setData } = useApi(`more-${kind}`, async (api) => {
    const [all, updates] = await Promise.all([api.library('server'), kind === 'new-series' ? api.updates(200, 'server') : Promise.resolve([])]);
    return { all, updates };
  });
  const list = useMemo(() => (data ? pick(kind, data.all, data.updates) : []), [data, kind]);

  if (loading) return <Loading />;
  if (error && !data) return <ErrorView message={error} onRetry={() => reload()} />;

  async function toggle(s: SeriesCard) {
    const want = !s.in_library;
    const set = (v: boolean) => setData((cur) => (cur ? { ...cur, all: withInLibrary(cur.all, s.id, v) } : cur));
    set(want);
    const result = await shelf.setInLibrary(s.id, want);
    if (result === null) set(!want);
    else say(want ? 'Added to your library.' : 'Removed from your library. Your place is kept.');
  }

  const { title, line } = KINDS[kind];
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View className="flex-1 bg-background">
      <FlatList
        key={grid.cols}
        testID={`more-${kind}`}
        className="flex-1"
        onLayout={(e) => grid.onLayout(e.nativeEvent.layout.width)}
        data={list}
        numColumns={grid.cols}
        keyExtractor={(s) => String(s.id)}
        contentContainerStyle={{ paddingHorizontal: grid.padding, paddingBottom: insets.bottom + 40 + miniSpace }}
        columnWrapperStyle={grid.cols > 1 ? { gap: grid.gap, marginBottom: 18 } : undefined}
        ListHeaderComponent={
          <View className="flex-row items-center gap-3 pb-5" style={{ paddingTop: insets.top + 16 }}>
            <IconButton icon="back" label="Back" onPress={back} variant="outline" testID="more-back" />
            <View className="min-w-0 flex-1">
              <Text variant="title" testID="page-title">
                {title}
              </Text>
              <Text variant="muted">{line}</Text>
            </View>
          </View>
        }
        ListEmptyComponent={<Empty title="Nothing here yet" text="Come back when your server has downloaded more." />}
        renderItem={({ item }) => <SeriesTile s={item} width={grid.tile} onToggleLibrary={(s) => void toggle(s)} pending={shelf.pending === item.id} />}
        refreshControl={<Refresh refreshing={refreshing} onRefresh={() => reload(true)} />}
      />
      {toast ? (
        <View className="absolute left-4 right-4 items-start" style={{ bottom: insets.bottom + 16 }} pointerEvents="none">
          <Balloon toast tail="none" lead={<SealMark size={24} flat />} testID="more-toast">
            {toast}
          </Balloon>
        </View>
      ) : null}
    </View>
  );
}
