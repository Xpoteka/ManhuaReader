/**
 * Ask for a series (1.0.0): search, ask, and see what happened to the asks. Admins say yes or no (or let
 * a reader download without asking, 1.38.0); ManhuaScraper then downloads it into the library. Only there when ManhuaScraper is connected.
 * Books and audiobooks (1.8.0): the same, searched in and sent to Chaptarr when an admin connected it.
 *
 * A series is looked for on every metadata site ManhuaScraper uses (1.18.0: MangaUpdates, MangaDex,
 * PornhwaDB, whatever it has turned on), as one list: the same series on two sites is one row, which says
 * where it was found. An admin also sees the kinds that are not connected yet, with the way to connect them.
 *
 * Asking is optimistic (1.1.0): the result shows as asked at once and the reader can go on; a Balloon says
 * how it went when the server answers, on whatever screen is open by then. If it failed, the ask is undone.
 */
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PullToRefresh } from '@/shared/ui/organisms/pull/PullToRefresh';
import { PageHeader, SectionTitle } from '@/shared/ui/organisms/PageHeader';
import { Empty, ErrorView, Loading } from '@/shared/ui/organisms/states';
import { useAppToast } from '@/domains/shell/components/Toast';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { BookKind, DiscoveredBook } from '@/domains/books/model/types';
import type { Discovered, DiscoverSource, RequestStatus, SeriesRequest } from '@/domains/requests/model/types';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { useSession } from '@/shared/session/session';
import { useApi } from '@/shared/api/useApi';
import { andList, N_, t, tn, translatedMap } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

type AskKind = 'comics' | BookKind;
const KIND_WORDS: Record<AskKind, { label: string; placeholder: string; none: string }> = translatedMap({
  comics: { label: N_('Manhua'), placeholder: N_('Title, or a link to its page'), none: N_('Nothing found. Try another title, or paste a link to its page.') },
  ebook: { label: N_('Book'), placeholder: N_('Book title or author'), none: N_('Chaptarr found nothing. Try another title or the author.') },
  audiobook: { label: N_('Audiobook'), placeholder: N_('Audiobook title or author'), none: N_('Chaptarr found nothing. Try another title or the author.') },
}, ['label', 'placeholder', 'none']);

/** What an admin reads on a kind that is not connected yet, and where it is connected. */
const CONNECT = translatedMap({
  scraper: {
    title: N_('ManhuaScraper is not connected'),
    text: N_('Series are asked for through ManhuaScraper: it looks them up and downloads them into the library.'),
    button: N_('Connect ManhuaScraper'),
    href: '/settings/admin/scraper' as Href,
  },
  chaptarr: {
    title: N_('Chaptarr is not connected'),
    text: N_('Books and audiobooks are asked for through Chaptarr: it searches for them and downloads them.'),
    button: N_('Connect Chaptarr'),
    href: '/settings/admin/chaptarr' as Href,
  },
}, ['title', 'text', 'button']);

/** "A", "A and B", "A, B and C". */
const listWords = andList;

/** A search result of either source, in one shape. */
type Found = { d: Discovered | DiscoveredBook; book: boolean };
/** Two sites can use the same id: a result is told apart by both. */
const keyOf = (d: { indexer: string; indexer_id: string }) => `${d.indexer}:${d.indexer_id}`;
const openHref = (f: Found) =>
  f.book
    ? (f.d as DiscoveredBook).book_id
      ? `/book/${(f.d as DiscoveredBook).book_id}`
      : null
    : (f.d as Discovered).series_id
      ? `/series/${(f.d as Discovered).series_id}`
      : null;

const STATUS: Record<RequestStatus, { label: string; variant: 'outline' | 'success' | 'destructive' | 'wash' }> = translatedMap({
  pending: { label: N_('Waiting for a yes'), variant: 'wash' },
  approved: { label: N_('Downloading'), variant: 'outline' },
  denied: { label: N_('Not this time'), variant: 'destructive' },
  available: { label: N_('In the library'), variant: 'success' },
});

/** How an ask stands; a book Chaptarr looked for in vain is not "Downloading" (1.39.0). */
const standing = (r: { status: RequestStatus; missing?: boolean }) =>
  r.status === 'approved' && r.missing ? { label: t('Nothing found yet'), variant: 'wash' as const } : STATUS[r.status];

export default function Requests() {
  useLanguageStamp(); // its texts follow the language
  const insets = useSafeAreaInsets();
  const miniSpace = useMiniPlayerSpace();
  const { client, account, handleError } = useSession();
  const admin = account?.role === 'admin';
  const { data, error, loading, refreshing, reload } = useApi('requests', (cl) => cl.requests());
  // what this account asks for is added at once: admins, and readers an admin lets download without asking
  const direct = admin || !!data?.direct;
  const say = useAppToast();
  const params = useLocalSearchParams<{ q?: string; kind?: AskKind }>();
  const [q, setQ] = useState(params.q ?? '');
  const [picked, setPicked] = useState<AskKind | null>(null);
  // asks on their way to the server, by the source's id
  const [asking, setAsking] = useState<Set<string>>(new Set());
  const [found, setFound] = useState<Found[] | null>(null);
  // how the last series search went: the sites asked, and whether ManhuaScraper answered at all
  const [outcome, setOutcome] = useState<{ sources: DiscoverSource[]; own: boolean } | null>(null);
  const latest = useRef(0);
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

  const series = !!data?.connected;
  const booksOn = !!data?.books;
  const ready = (k: AskKind) => (k === 'comics' ? series : booksOn);
  // an admin also sees what is not connected yet (and how to connect it); a reader only what can be asked for
  const kinds: AskKind[] = admin
    ? ['comics', 'ebook', 'audiobook']
    : [...(series ? ['comics' as const] : []), ...(booksOn ? ['ebook' as const, 'audiobook' as const] : [])];
  const wanted = picked ?? params.kind ?? (series || !booksOn ? 'comics' : 'ebook');
  const kind: AskKind = kinds.includes(wanted) ? wanted : (kinds[0] ?? 'comics');

  const search = (k: AskKind = kind) =>
    run('search', async () => {
      if (!ready(k)) return;
      if (q.trim().length < 2) throw new Error(t('Type at least two letters.'));
      const mine = ++latest.current;
      if (k === 'comics') {
        const answer = await client!.discover(q.trim());
        if (mine !== latest.current) return; // another search was started meanwhile
        setFound(answer.results.map((d) => ({ d, book: false })));
        setOutcome({ sources: answer.sources, own: answer.own });
      } else {
        const books = await client!.discoverBooks(q.trim(), k);
        if (mine !== latest.current) return;
        setFound(books.map((d) => ({ d, book: true })));
        setOutcome(null);
      }
    });

  // Coming from the Library's search with a title: look it up at once.
  const searched = useRef(false);
  useEffect(() => {
    if (searched.current || !client || !data || !params.q || (params.q ?? '').trim().length < 2) return;
    searched.current = true;
    void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, params.q, data]);

  const mark = (key: string, request: Discovered['request']) =>
    setFound((list) => (list ?? []).map((x) => (keyOf(x.d) === key ? { ...x, d: { ...x.d, request } } : x)));
  const setAsk = (id: string, on: boolean) =>
    setAsking((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Shows the ask as made at once; the Balloon says later whether it worked, and a failed ask is undone. */
  function ask(f: Found) {
    const d = f.d;
    const what = f.book && (d as DiscoveredBook).author ? t('{title} by {author}', { title: d.title, author: (d as DiscoveredBook).author }) : d.title;
    const key = keyOf(d);
    setNote(null);
    setAsk(key, true);
    mark(key, { id: -1, status: direct ? 'approved' : 'pending', mine: true });
    const body = f.book
      ? {
          indexer: d.indexer,
          indexer_id: d.indexer_id,
          title: d.title,
          cover: d.cover,
          year: d.year,
          author: (d as DiscoveredBook).author,
          foreign_author_id: (d as DiscoveredBook).foreign_author_id,
        }
      : { indexer: d.indexer, indexer_id: d.indexer_id, title: d.title, cover: d.cover, year: d.year, type: d.type, adult: d.adult };
    client!
      .requestSeries(body)
      .then((r) => {
        mark(key, { id: r.id, status: r.status, mine: true });
        const done = f.book ? t('{what} is sent to Chaptarr. It shows up once it is downloaded.', { what }) : t('{title} is added. Chapters show up as they download.', { title: d.title });
        say(r.status === 'approved' ? done : t('Asked for {what}. An admin says yes or no.', { what }), {
          seal: true,
          testID: 'request-toast',
        });
        void reload();
      })
      .catch((e) => {
        mark(key, d.request);
        say(`${direct ? t('{title} was not added.', { title: d.title }) : t('{title} was not asked for.', { title: d.title })} ${handleError(e)}`, { symbol: 'sweat', testID: 'request-toast', ms: 5000 });
      })
      .finally(() => setAsk(key, false));
  }

  if (loading) return <Loading label={t('Opening requests')} />;
  if (error && !data) return <ErrorView title={t('Requests did not load')} message={error} onRetry={() => reload()} />;
  const connected = kinds.length > 0;
  const list = data?.requests ?? [];
  const isReady = ready(kind);
  const connect = CONNECT[kind === 'comics' ? 'scraper' : 'chaptarr'];
  // where the search looks: said before a search, and after one when a site did not answer
  const siteNames = (data?.sources ?? []).map((x) => x.name);
  const silent = (outcome?.sources ?? []).filter((x) => !x.ok).map((x) => x.name);
  const looks =
    kind !== 'comics'
      ? t('Looks in Chaptarr.')
      : outcome?.own
        ? t('ManhuaScraper did not answer, so only MangaUpdates was searched.')
        : silent.length
          ? t('{listWords} did not answer. The rest is below.', { listWords: listWords(silent) })
          : siteNames.length
            ? t('Looks on {listWords}.', { listWords: listWords(siteNames) })
            : null;
  const waiting = list.filter((r) => r.status === 'pending');
  const rest = list.filter((r) => r.status !== 'pending');

  return (
    <PullToRefresh refreshing={refreshing} onRefresh={() => void reload(true)}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 + miniSpace }} className="flex-1 bg-background">
        <View className="mx-auto w-full max-w-[760px] gap-5 px-4">
          <PageHeader
            title={kinds.length > 1 ? t('Ask for something') : booksOn ? t('Ask for a book') : t('Ask for a series')}
            testID="requests-title"
            description={
              admin
                ? t('Your own asks are added at once. Readers wait for a yes from you, unless they download without asking (Settings, Users).')
                : direct
                  ? t('What you add downloads into the library at once.')
                  : t('An admin says yes, then it downloads into the library.')
            }
            right={<IconButton icon="back" label={t('Back')} onPress={back} variant="outline" testID="requests-back" />}
            className="pb-0"
          />
          {!connected ? (
            <Empty title={t('Not available here')} text={t('Asking for series needs ManhuaScraper, and for books Chaptarr. An admin can connect them in Settings.')} />
          ) : (
            <>
              <View className="gap-2">
                {kinds.length > 1 ? (
                  <Segmented
                    label={t('What to ask for')}
                    value={kind}
                    onChange={(k) => {
                      setPicked(k);
                      setFound(null);
                      setOutcome(null);
                      setNote(null);
                      latest.current++;
                      if (q.trim().length >= 2) void search(k);
                    }}
                    options={kinds.map((k) => ({
                      value: k,
                      label: KIND_WORDS[k].label,
                      icon: k === 'ebook' ? ('book' as const) : k === 'audiobook' ? ('headphones' as const) : undefined,
                      testID: `ask-kind-${k}`,
                    }))}
                  />
                ) : null}
                {isReady ? (
                  <>
                    <View className="flex-row items-center gap-2">
                      <Input
                        testID="discover-search"
                        icon="search"
                        containerClassName="min-w-0 flex-1"
                        value={q}
                        onChangeText={setQ}
                        onSubmitEditing={() => void search()}
                        returnKeyType="search"
                        placeholder={KIND_WORDS[kind].placeholder}
                        autoCorrect={false}
                      />
                      <Button testID="discover-go" title={t('Search')} size="sm" busy={busy === 'search'} onPress={() => void search()} />
                    </View>
                    {looks ? (
                      <Text testID="discover-sources" variant="caption" className="text-muted-foreground">
                        {looks}
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Empty testID="ask-connect" symbol="sweat" title={connect.title} text={connect.text} className="py-8">
                    <Button testID="ask-connect-go" title={connect.button} icon="plug" onPress={() => router.push(connect.href)} />
                  </Empty>
                )}
                {note ? (
                  <Text testID="requests-message" variant="ui" className={note.error ? 'text-destructive' : 'text-muted-foreground'}>
                    {note.text}
                  </Text>
                ) : null}
              </View>
              {found && isReady ? (
                <View className="gap-1" testID="discover-results">
                  {!found.length ? <Text variant="muted">{KIND_WORDS[kind].none}</Text> : null}
                  {found.map((f) => {
                    const d = f.d;
                    const here = openHref(f);
                    const s = f.book ? null : (d as Discovered);
                    const chapters = s?.latest_chapter ? Math.floor(s.latest_chapter) : 0;
                    const line = f.book
                      ? [(d as DiscoveredBook).author, d.year].filter(Boolean).join(', ')
                      : [d.type, d.year, chapters ? tn('{n} chapters', chapters) : null, d.adult ? '18+' : null]
                          .filter(Boolean)
                          .join(', ');
                    const bundle = f.book && (d as DiscoveredBook).bundle;
                    const from = s?.source ? t('On {listWords}', { listWords: listWords([s.source, ...(s.also ?? [])]) }) : null;
                    const key = keyOf(d);
                    return (
                      <View key={key} testID={`found-${d.indexer_id}`} className="flex-row items-center gap-3 border-b-hairline border-border py-2">
                        <Thumb uri={d.cover} square={f.book && (d as DiscoveredBook).kind === 'audiobook'} />
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text variant="ui-strong" numberOfLines={2}>
                            {d.title}
                          </Text>
                          <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
                            {line}
                          </Text>
                          {bundle ? (
                            <Text testID={`bundle-${d.indexer_id}`} variant="caption" className="text-muted-foreground" numberOfLines={2}>
                              {t('Several books in one. The single books are found more often.')}
                            </Text>
                          ) : null}
                          {from ? (
                            <Text testID={`from-${d.indexer_id}`} variant="caption" className="text-muted-foreground" numberOfLines={1}>
                              {from}
                            </Text>
                          ) : null}
                        </View>
                        {here ? (
                          <Button title={t('Open')} variant="outline" size="sm" onPress={() => router.push(here)} />
                        ) : d.request ? (
                          <Badge
                            testID={`asked-${d.indexer_id}`}
                            variant={asking.has(key) ? 'wash' : standing(d.request).variant}
                            label={asking.has(key) ? (direct ? t('Adding') : t('Asked')) : standing(d.request).label}
                          />
                        ) : s?.in_scraper ? (
                          <Badge testID={`coming-${d.indexer_id}`} variant="outline" label={t('Downloading')} />
                        ) : (
                          <Button testID={`ask-${d.indexer_id}`} title={direct ? t('Add') : t('Ask')} icon="plus" size="sm" onPress={() => ask(f)} />
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {waiting.length ? (
                <View className="gap-1">
                  <SectionTitle title={admin ? t('Waiting for you') : t('Waiting')} right={String(waiting.length)} />
                  {waiting.map((r) => (
                    <RequestRow key={r.id} r={r} admin={admin} busy={busy} run={run} />
                  ))}
                </View>
              ) : null}
              {rest.length ? (
                <View className="gap-1">
                  <SectionTitle title={t('Earlier')} />
                  {rest.map((r) => (
                    <RequestRow key={r.id} r={r} admin={admin} busy={busy} run={run} />
                  ))}
                </View>
              ) : null}
              {!list.length && !found && isReady ? <Text variant="muted">{t('Nothing asked yet. Search for a title above.')}</Text> : null}
            </>
          )}
        </View>
      </ScrollView>
    </PullToRefresh>
  );
}

/** A cover from the site it was found on, or through this server (a path) when the site keeps its pictures to itself; or a blank one. */
function Thumb({ uri, square }: { uri: string | null; square?: boolean }) {
  const { client } = useSession();
  const size = { width: 44, height: square ? 44 : 62 };
  const source = !uri ? null : uri.startsWith('/') ? (client ? client.picture(uri) : null) : { uri };
  return (
    <View className="items-center justify-center" style={{ width: 44, height: 62 }}>
      <View className="overflow-hidden rounded-sm bg-muted" style={size}>
        {source ? <Image source={source} style={size} contentFit="cover" /> : null}
      </View>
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
  const st = standing(r);
  const who = admin && !r.mine && r.requested_by ? t('asked by {requested_by}', { requested_by: r.requested_by }) : null;
  const book = r.kind === 'ebook' || r.kind === 'audiobook';
  return (
    <View testID={`request-${r.id}`} className="gap-2 border-b-hairline border-border py-2">
      <View className="flex-row items-center gap-3">
        <Thumb uri={r.cover} square={r.kind === 'audiobook'} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="ui-strong" numberOfLines={2}>
            {r.title}
          </Text>
          <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>
            {[who, r.type, book ? r.author : null, r.year, r.note].filter(Boolean).join(', ')}
          </Text>
          {r.status === 'approved' && r.missing ? (
            <Text testID={`missing-${r.id}`} variant="caption" className="text-muted-foreground">
              {t('No download found so far. It is looked for again every day.')}
            </Text>
          ) : null}
        </View>
        <Badge variant={st.variant} label={st.label} />
      </View>
      <View className="flex-row flex-wrap gap-2 pl-14">
        {r.series_id ? <Button title={t('Open')} variant="outline" size="sm" onPress={() => router.push(`/series/${r.series_id}`)} /> : null}
        {r.book_id ? <Button title={t('Open')} variant="outline" size="sm" onPress={() => router.push(`/book/${r.book_id}`)} /> : null}
        {admin && r.status === 'pending' ? (
          <>
            <Button
              testID={`approve-${r.id}`}
              title={t('Yes, add it')}
              icon="check"
              size="sm"
              busy={busy === `yes-${r.id}`}
              onPress={() => void run(`yes-${r.id}`, async () => void (await client!.decideRequest(r.id, 'approved')))}
            />
            <Button
              testID={`deny-${r.id}`}
              title={t('No')}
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
            title={r.mine && r.status === 'pending' ? t('Take back') : t('Remove')}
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
