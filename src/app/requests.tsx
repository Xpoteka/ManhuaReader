/**
 * Ask for a series (1.0.0): search MangaUpdates, ask, and see what happened to the asks. Admins say yes
 * or no; ManhuaScraper then downloads it into the library. Only there when ManhuaScraper is connected.
 */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageHeader, SectionTitle } from '@/components/PageHeader';
import { Empty, ErrorView, Loading } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button, IconButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import type { Discovered, RequestStatus, SeriesRequest } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';

const STATUS: Record<RequestStatus, { label: string; variant: 'outline' | 'success' | 'destructive' | 'wash' }> = {
  pending: { label: 'Waiting for a yes', variant: 'wash' },
  approved: { label: 'Downloading', variant: 'outline' },
  denied: { label: 'Not this time', variant: 'destructive' },
  available: { label: 'In the library', variant: 'success' },
};

export default function Requests() {
  const insets = useSafeAreaInsets();
  const { client, account, handleError } = useSession();
  const admin = account?.role === 'admin';
  const { data, error, loading, refreshing, reload } = useApi('requests', (cl) => cl.requests());
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Discovered[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  async function run(key: string, fn: () => Promise<string | void>) {
    setBusy(key);
    setNote(null);
    try {
      const text = await fn();
      if (text) setNote({ text, error: false });
      void reload();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  const search = () =>
    run('search', async () => {
      if (q.trim().length < 2) throw new Error('Type at least two letters.');
      setFound(await client!.discover(q.trim()));
    });

  const ask = (d: Discovered) =>
    run(`ask-${d.indexer_id}`, async () => {
      const r = await client!.requestSeries({ indexer_id: d.indexer_id, title: d.title, cover: d.cover, year: d.year, type: d.type, adult: d.adult });
      setFound((list) => (list ?? []).map((x) => (x.indexer_id === d.indexer_id ? { ...x, request: { id: r.id, status: r.status, mine: true } } : x)));
      return r.status === 'approved' ? `${d.title} is added. Chapters show up as they download.` : `Asked for ${d.title}. An admin says yes or no.`;
    });

  if (loading) return <Loading label="Opening requests" />;
  if (error && !data) return <ErrorView title="Requests did not load" message={error} onRetry={() => reload()} />;
  const connected = !!data?.connected;
  const list = data?.requests ?? [];
  const waiting = list.filter((r) => r.status === 'pending');
  const rest = list.filter((r) => r.status !== 'pending');

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
      className="flex-1 bg-background"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void reload(true)} />}>
      <View className="mx-auto w-full max-w-[760px] gap-5 px-4">
        <PageHeader
          title="Ask for a series"
          testID="requests-title"
          description={admin ? 'Your own asks are added at once. Readers wait for a yes from you.' : 'An admin says yes, then it downloads into the library.'}
          right={<IconButton icon="back" label="Back" onPress={back} variant="outline" testID="requests-back" />}
          className="pb-0"
        />
        {!connected ? (
          <Empty title="Not available here" text="Asking for series needs ManhuaScraper. An admin can connect it in Settings." />
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <Input
                  testID="discover-search"
                  icon="search"
                  containerClassName="min-w-0 flex-1"
                  value={q}
                  onChangeText={setQ}
                  onSubmitEditing={() => void search()}
                  returnKeyType="search"
                  placeholder="Title, as on MangaUpdates"
                  autoCorrect={false}
                />
                <Button testID="discover-go" title="Search" size="sm" busy={busy === 'search'} onPress={() => void search()} />
              </View>
              {note ? (
                <Text testID="requests-message" variant="ui" className={note.error ? 'text-destructive' : 'text-muted-foreground'}>
                  {note.text}
                </Text>
              ) : null}
            </View>
            {found ? (
              <View className="gap-1" testID="discover-results">
                {!found.length ? <Text variant="muted">Nothing found on MangaUpdates. Try another title.</Text> : null}
                {found.map((d) => (
                  <View key={d.indexer_id} testID={`found-${d.indexer_id}`} className="flex-row items-center gap-3 border-b-hairline border-border py-2">
                    <Thumb uri={d.cover} />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text variant="ui-strong" numberOfLines={2}>
                        {d.title}
                      </Text>
                      <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
                        {[d.type, d.year, d.adult ? '18+' : null].filter(Boolean).join(', ')}
                      </Text>
                    </View>
                    {d.series_id ? (
                      <Button title="Open" variant="outline" size="sm" onPress={() => router.push(`/series/${d.series_id}`)} />
                    ) : d.request ? (
                      <Badge variant={STATUS[d.request.status].variant} label={STATUS[d.request.status].label} />
                    ) : (
                      <Button
                        testID={`ask-${d.indexer_id}`}
                        title={admin ? 'Add' : 'Ask'}
                        icon="plus"
                        size="sm"
                        busy={busy === `ask-${d.indexer_id}`}
                        onPress={() => void ask(d)}
                      />
                    )}
                  </View>
                ))}
              </View>
            ) : null}
            {waiting.length ? (
              <View className="gap-1">
                <SectionTitle title={admin ? 'Waiting for you' : 'Waiting'} right={String(waiting.length)} />
                {waiting.map((r) => (
                  <RequestRow key={r.id} r={r} admin={admin} busy={busy} run={run} />
                ))}
              </View>
            ) : null}
            {rest.length ? (
              <View className="gap-1">
                <SectionTitle title="Earlier" />
                {rest.map((r) => (
                  <RequestRow key={r.id} r={r} admin={admin} busy={busy} run={run} />
                ))}
              </View>
            ) : null}
            {!list.length && !found ? <Text variant="muted">Nothing asked yet. Search for a title above.</Text> : null}
          </>
        )}
      </View>
    </ScrollView>
  );
}

/** A cover from MangaUpdates (outside this server), or a blank one. */
function Thumb({ uri }: { uri: string | null }) {
  return (
    <View className="overflow-hidden rounded-sm bg-muted" style={{ width: 44, height: 62 }}>
      {uri ? <Image source={{ uri }} style={{ width: 44, height: 62 }} contentFit="cover" /> : null}
    </View>
  );
}

function RequestRow({
  r,
  admin,
  busy,
  run,
}: {
  r: SeriesRequest;
  admin: boolean;
  busy: string | null;
  run: (key: string, fn: () => Promise<string | void>) => Promise<void>;
}) {
  const { client } = useSession();
  const st = STATUS[r.status];
  const who = admin && !r.mine && r.requested_by ? `asked by ${r.requested_by}` : null;
  return (
    <View testID={`request-${r.id}`} className="gap-2 border-b-hairline border-border py-2">
      <View className="flex-row items-center gap-3">
        <Thumb uri={r.cover} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="ui-strong" numberOfLines={2}>
            {r.title}
          </Text>
          <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>
            {[who, r.type, r.year, r.note].filter(Boolean).join(', ')}
          </Text>
        </View>
        <Badge variant={st.variant} label={st.label} />
      </View>
      <View className="flex-row flex-wrap gap-2 pl-14">
        {r.series_id ? <Button title="Open" variant="outline" size="sm" onPress={() => router.push(`/series/${r.series_id}`)} /> : null}
        {admin && r.status === 'pending' ? (
          <>
            <Button
              testID={`approve-${r.id}`}
              title="Yes, add it"
              icon="check"
              size="sm"
              busy={busy === `yes-${r.id}`}
              onPress={() => void run(`yes-${r.id}`, async () => void (await client!.decideRequest(r.id, 'approved')))}
            />
            <Button
              testID={`deny-${r.id}`}
              title="No"
              variant="outline"
              size="sm"
              busy={busy === `no-${r.id}`}
              onPress={() => void run(`no-${r.id}`, async () => void (await client!.decideRequest(r.id, 'denied')))}
            />
          </>
        ) : null}
        {(r.mine && r.status !== 'approved' && r.status !== 'available') || (admin && r.status !== 'pending') ? (
          <Button
            testID={`cancel-${r.id}`}
            title={r.mine && r.status === 'pending' ? 'Take back' : 'Remove'}
            variant="link"
            size="sm"
            busy={busy === `cancel-${r.id}`}
            onPress={() => void run(`cancel-${r.id}`, async () => void (await client!.cancelRequest(r.id)))}
          />
        ) : null}
      </View>
    </View>
  );
}
