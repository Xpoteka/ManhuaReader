/**
 * Admin-only parts of Settings: the library folders and metadata, the optional connection to
 * ManhuaScraper, the list sites and the accounts. Everything is kept on the ManhuaReader server.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { FolderPicker } from '@/components/FolderPicker';
import { SettingRow, SettingsCard } from '@/components/SettingsCard';
import { useConfirm } from '@/components/Sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import type { LibraryKind, LibraryStatus, ListService, Role, ServerSettings, Unmatched, UserRow } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const MIN_PASSWORD = 8;

type Note = { text: string; error: boolean } | null;

function NoteText({ note, testID }: { note: Note; testID: string }) {
  if (!note) return null;
  return (
    <Text testID={testID} variant="ui" className={cn(note.error ? 'text-destructive' : 'text-muted-foreground')}>
      {note.text}
    </Text>
  );
}

export function AdminSettings() {
  return (
    <>
      <LibrarySettings />
      <ScraperSettings />
      <ChaptarrSettings />
      <ListSitesSettings />
      <UsersSettings />
    </>
  );
}

function countText(st: LibraryStatus): string {
  const c = st.counts;
  const parts = [`${c.series} series`, `${c.chapters} chapters`];
  if (st.metadata && c.pending) parts.push(`${c.pending} still to look up`);
  if (st.metadata && c.unmatched) parts.push(`${c.unmatched} without a match`);
  if (c.orphan_progress) parts.push(`progress for ${c.orphan_progress} chapter(s) not in the folders`);
  return parts.join(', ');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 books and 3 audiobooks, last read 07/12/2026, 10:20:00" (1.6.0). */
function booksLine(st: LibraryStatus): string | null {
  if (!st.libraries.some((l) => l.kind === 'books')) return null;
  const b = st.books_scan;
  if (b?.running) return 'Reading the books folders…';
  if (b?.error) return b.error;
  const what = `${plural(st.counts.ebooks ?? 0, 'book', 'books')} and ${plural(st.counts.audiobooks ?? 0, 'audiobook', 'audiobooks')}`;
  return b?.finished_at ? `Books: ${what}, last read ${new Date(b.finished_at).toLocaleString()}.` : `Books: ${what}.`;
}

const KIND_WORDS: Record<LibraryKind, string> = { comics: 'Manhua', books: 'Books and audiobooks' };

/**
 * The library folders ManhuaReader reads itself, the scan, metadata, and the series it could not
 * match. ManhuaScraper is not needed for any of it; its manhua.json files only make it faster and surer.
 */
export function LibrarySettings() {
  const { client, handleError } = useSession();
  const [st, setSt] = useState<LibraryStatus | null>(null);
  const [s, setS] = useState<ServerSettings | null>(null);
  const [todo, setTodo] = useState<Unmatched[]>([]);
  const [path, setPath] = useState('');
  const [kind, setKind] = useState<LibraryKind>('comics');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [picking, setPicking] = useState(false);
  const [ask, dialog] = useConfirm();

  const load = useCallback(() => {
    if (!client) return;
    Promise.all([client.libraryStatus(), client.settings(), client.unmatched()])
      .then(([a, b, c]) => {
        setSt(a);
        setS(b);
        setTodo(c);
      })
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError]);
  useEffect(load, [load]);

  // While a scan runs, look again every few seconds.
  useEffect(() => {
    if (!st?.scan.running && !st?.books_scan?.running) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [st, load]);

  async function run(what: string, fn: () => Promise<string | void>) {
    setBusy(what);
    setNote(null);
    try {
      const text = await fn();
      if (text) setNote({ text, error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  const add = (folder = path) =>
    run('add', async () => {
      if (!folder.trim())
        throw new Error(kind === 'books' ? 'Type the folder as the server sees it, like /books.' : 'Type the folder as the server sees it, like /library.');
      setSt(await client!.addLibrary(folder.trim(), kind));
      setPath('');
      setPicking(false);
      return `Added ${folder.trim()}. Reading it now.`;
    });
  const scan = () =>
    run('scan', async () => {
      setSt(await client!.scanLibrary());
      return 'Reading the folders again. New and changed series show up as they are found.';
    });

  async function setFlag(body: { metadata?: boolean; show_adult_default?: boolean }) {
    try {
      setS(await client!.updateSettings(body));
      load();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  }

  const scanLine = st
    ? st.scan.running
      ? `Reading the folders… ${st.scan.folders} so far`
      : st.scan.error
        ? st.scan.error
        : st.scan.finished_at
          ? `Last read ${new Date(st.scan.finished_at).toLocaleString()}: ${countText(st)}.`
          : countText(st)
    : '';

  return (
    <SettingsCard
      title="Library"
      testID="library-settings"
      description="The folders this server reads from. Manhua: a folder per series, with CBZ or ZIP files or folders of pictures. Books and audiobooks: a folder per book, with EPUB, PDF, M4B or MP3 files (the way Chaptarr, Readarr and Audiobookshelf keep them). Any tool can write into them.">
      {dialog}
      {(st?.libraries ?? []).map((l) => (
        <View key={l.id} testID={`library-${l.id}`} className="flex-row items-center gap-3 border-b-hairline border-border py-3">
          <Icon name={l.kind === 'books' ? 'book' : 'drive'} size={16} className="text-muted-foreground" />
          <View className="min-w-0 flex-1">
            <Text variant="ui" selectable>
              {l.path}
            </Text>
            <Text variant="caption" className="text-muted-foreground">
              {KIND_WORDS[l.kind ?? 'comics']}
            </Text>
          </View>
          <Button
            title="Remove"
            variant="link"
            size="sm"
            onPress={async () => {
              const ok = await ask({
                title: `Stop reading ${l.path}?`,
                text:
                  l.kind === 'books'
                    ? 'Its books disappear from the app; the files stay where they are. Added back within 30 days, everyone picks up where they were.'
                    : 'Its series disappear from the app; the files stay where they are. Added back within 30 days, everything picks up where it was.',
                ok: 'Remove',
                destructive: true,
              });
              if (ok) void run('remove', async () => setSt(await client!.removeLibrary(l.id)));
            }}
          />
        </View>
      ))}
      <View className="gap-2.5 border-b-hairline border-border py-3">
        {picking ? (
          <>
            <View className="flex-row items-center gap-2">
              <Text variant="ui-strong" className="min-w-0 flex-1">
                Add a library
              </Text>
              <Button testID="library-pick-close" title="Cancel" variant="link" size="sm" onPress={() => setPicking(false)} />
            </View>
            <Segmented
              size="sm"
              label="What the folder holds"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'comics', label: 'Manhua', testID: 'library-kind-comics' },
                { value: 'books', label: 'Books and audiobooks', testID: 'library-kind-books' },
              ]}
            />
            <FolderPicker kind={kind} busy={busy === 'add'} onAdd={(p) => void add(p)} />
            <Text variant="caption" className="text-muted-foreground">
              Not listed? ManhuaReader runs in a container and only sees the folders mounted into it. Add the folder as a volume in its YAML (on TrueNAS: Apps,
              ManhuaReader, Edit), like {'"- /mnt/pool/manga2:/manga2:ro"'}, restart the app, and it shows up here. Or type a folder it sees:
            </Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Input
                testID="library-path"
                icon="drive"
                containerClassName="min-w-[200px] flex-1"
                value={path}
                onChangeText={setPath}
                placeholder={
                  kind === 'books'
                    ? 'The books folder on the server, like /books'
                    : st?.libraries.length
                      ? 'Another folder, like /library2'
                      : 'The folder on the server, like /library'
                }
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Button testID="library-add" title="Add folder" icon="plus" variant="outline" size="sm" busy={busy === 'add'} onPress={() => void add()} />
            </View>
          </>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-2">
          {picking ? null : (
            <Button
              testID="library-new"
              title="Add a library"
              icon="plus"
              variant="outline"
              size="sm"
              onPress={() => {
                setNote(null);
                setPicking(true);
              }}
            />
          )}
          <Button
            testID="library-scan"
            title="Read the folders now"
            icon="refresh"
            size="sm"
            busy={busy === 'scan' || !!st?.scan.running || !!st?.books_scan?.running}
            onPress={() => void scan()}
          />
        </View>
        <Text testID="library-status" variant="caption" className={cn(st?.scan.error ? 'text-destructive' : 'text-muted-foreground')}>
          {scanLine}
        </Text>
        {st && booksLine(st) ? (
          <Text testID="books-status" variant="caption" className={cn(st.books_scan?.error ? 'text-destructive' : 'text-muted-foreground')}>
            {booksLine(st)}
          </Text>
        ) : null}
        <NoteText note={note} testID="library-message" />
      </View>
      <SettingRow title="Look up details" description="Covers, descriptions, tags and cast from AniList, MangaUpdates and MangaDex, a few series a minute.">
        <Switch testID="metadata-switch" label="Look up details" value={s?.metadata !== false} onValueChange={(v) => void setFlag({ metadata: v })} />
      </SettingRow>
      <SettingRow title="Show 18+ series by default" description="For accounts allowed 18+ that did not choose themselves.">
        <Switch
          testID="adult-default"
          label="Show 18+ series by default"
          value={!!s?.show_adult_default}
          onValueChange={(v) => void setFlag({ show_adult_default: v })}
        />
      </SettingRow>
      {s?.library_hook ? (
        <View className="gap-2 border-b-hairline border-border py-3">
          <Text variant="ui-strong">New chapters at once</Text>
          <Text variant="caption" className="text-muted-foreground">
            Optional. Paste these into ManhuaScraper, Settings, Reader apps, so each download shows up right away. For Chaptarr: Settings, Connect, add a
            Webhook with this address, any user name, and the secret as the password. Without them the folders are read every 15 minutes.
          </Text>
          <Text testID="library-hook-url" variant="caption-strong" selectable className="rounded-sm bg-muted px-2 py-1.5">
            {s.library_hook.url}
          </Text>
          <View className="flex-row items-center gap-2">
            <Text testID="library-hook-secret" variant="caption-strong" selectable className="min-w-0 flex-1 rounded-sm bg-muted px-2 py-1.5">
              {showSecret ? s.library_hook.secret : '••••••••••••••••'}
            </Text>
            <Button title={showSecret ? 'Hide' : 'Show secret'} variant="link" size="sm" onPress={() => setShowSecret(!showSecret)} />
          </View>
        </View>
      ) : null}
      <View className="gap-1 pt-3" testID="needs-match">
        <Text variant="ui-strong">Needs a match{todo.length ? ` (${todo.length})` : ''}</Text>
        <Text variant="caption" className="text-muted-foreground">
          {todo.length
            ? 'Series no site was sure about. Open one and choose Fix match from its menu.'
            : 'Every series found its details, or is still waiting for its turn.'}
        </Text>
        {todo.slice(0, 20).map((u) => (
          <Button key={u.series_id} title={u.title} variant="link" size="sm" className="self-start" onPress={() => router.push(`/series/${u.series_id}`)} />
        ))}
        {todo.length > 20 ? (
          <Text variant="caption" className="text-muted-foreground">
            and {todo.length - 20} more
          </Text>
        ) : null}
      </View>
    </SettingsCard>
  );
}

/** ManhuaScraper, optional: requests for new series, what is still downloading, the release calendar. */
export function ScraperSettings() {
  const { client, handleError } = useSession();
  const [s, setS] = useState<ServerSettings | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [connected, setConnected] = useState<string | null>(null);

  useEffect(() => {
    client
      ?.settings()
      .then((x) => {
        setS(x);
        setUrl(x.scraper_url);
      })
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError]);

  async function run(what: string, fn: () => Promise<string>) {
    setBusy(what);
    setNote(null);
    try {
      setNote({ text: await fn(), error: false });
    } catch (e) {
      setConnected(null);
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run('save', async () => {
      const next = await client!.updateSettings({ scraper_url: url, ...(key.trim() ? { scraper_api_key: key.trim() } : {}) });
      setS(next);
      setUrl(next.scraper_url);
      setKey('');
      if (!next.scraper_url) return 'Saved. Requests and the calendar are off.';
      const t = await client!.testScraper();
      setConnected(`ManhuaScraper ${t.version}`);
      return 'Saved.';
    });
  const test = () =>
    run('test', async () => {
      const t = await client!.testScraper();
      setConnected(`ManhuaScraper ${t.version}`);
      return `Connected to ManhuaScraper ${t.version}.`;
    });

  return (
    <SettingsCard
      title="ManhuaScraper (optional)"
      testID="scraper-settings"
      description="Not needed to read. Connected, readers can ask for new series, and series pages show what is still downloading and when the next chapter is expected.">
      <View className="gap-2.5 pb-1">
        <Input
          testID="scraper-url"
          icon="link"
          value={url}
          onChangeText={setUrl}
          placeholder="http://10.10.10.47:8787"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
        />
        <Input
          testID="scraper-key"
          icon="key"
          value={key}
          onChangeText={setKey}
          placeholder={s?.scraper_api_key_set ? `API key set, ending ${s.scraper_api_key_hint}` : 'API key, from ManhuaScraper Settings, Security'}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View className="flex-row flex-wrap gap-2">
          <Button testID="scraper-save" title="Save" size="sm" busy={busy === 'save'} onPress={() => void save()} />
          <Button testID="scraper-test" title="Test" icon="plug" variant="outline" size="sm" busy={busy === 'test'} onPress={() => void test()} />
        </View>
        {connected ? (
          <View className="flex-row flex-wrap items-center gap-2" testID="scraper-connected">
            <Badge variant="success">
              <Icon name="check" size={12} className="text-success" />
              <Text>Connected</Text>
            </Badge>
            <Text variant="caption" className="text-muted-foreground">
              {connected}
            </Text>
          </View>
        ) : null}
        <NoteText note={note} testID="scraper-message" />
      </View>
    </SettingsCard>
  );
}

/**
 * Chaptarr, optional (1.6.0): better titles, series and covers for books it downloaded, and the books it
 * expects on the Calendar. The books folders are read without it.
 */
export function ChaptarrSettings() {
  const { client, handleError } = useSession();
  const [s, setS] = useState<ServerSettings | null>(null);
  const [st, setSt] = useState<LibraryStatus | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [connected, setConnected] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!client) return;
    Promise.all([client.settings(), client.libraryStatus()])
      .then(([x, y]) => {
        setS(x);
        setUrl(x.chaptarr_url ?? '');
        setSt(y);
      })
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError]);
  useEffect(load, [load]);

  async function run(what: string, fn: () => Promise<string>) {
    setBusy(what);
    setNote(null);
    try {
      setNote({ text: await fn(), error: false });
    } catch (e) {
      setConnected(null);
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  const check = async () => {
    const t = await client!.testChaptarr();
    setConnected(`${t.app || 'Chaptarr'} ${t.version}`);
    // the books are matched in the background: look again in a moment
    setTimeout(load, 4000);
    return `Connected to ${t.app || 'Chaptarr'} ${t.version}. Matching your books with it now.`;
  };
  const save = () =>
    run('save', async () => {
      const next = await client!.updateSettings({ chaptarr_url: url, ...(key.trim() ? { chaptarr_api_key: key.trim() } : {}) });
      setS(next);
      setUrl(next.chaptarr_url ?? '');
      setKey('');
      if (!next.chaptarr_url) return 'Saved. Chaptarr is off; the books folders are still read.';
      return check();
    });
  const test = () => run('test', check);

  const sync = st?.chaptarr;
  const syncLine = sync?.error
    ? `Last try: ${sync.error}`
    : sync?.at
      ? `Last matched ${new Date(sync.at).toLocaleString()}: ${plural(sync.matched, 'book', 'books')} found in Chaptarr.`
      : null;

  return (
    <SettingsCard
      title="Chaptarr (optional)"
      testID="chaptarr-settings"
      description="Not needed to read: the books folders are read without it. Connected, books and audiobooks can be asked for (it searches for them and downloads them), books it downloaded get its titles, series and covers, and the Calendar shows the books it expects.">
      <View className="gap-2.5 pb-1">
        <Input
          testID="chaptarr-url"
          icon="link"
          value={url}
          onChangeText={setUrl}
          placeholder="http://10.10.10.47:30465"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
        />
        <Input
          testID="chaptarr-key"
          icon="key"
          value={key}
          onChangeText={setKey}
          placeholder={s?.chaptarr_api_key_set ? `API key set, ending ${s.chaptarr_api_key_hint ?? ''}` : 'API key, from Chaptarr Settings, General'}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View className="flex-row flex-wrap gap-2">
          <Button testID="chaptarr-save" title="Save" size="sm" busy={busy === 'save'} onPress={() => void save()} />
          <Button
            testID="chaptarr-test"
            title="Test"
            icon="plug"
            variant="outline"
            size="sm"
            disabled={!s?.chaptarr_url}
            busy={busy === 'test'}
            onPress={() => void test()}
          />
        </View>
        {connected ? (
          <View className="flex-row flex-wrap items-center gap-2" testID="chaptarr-connected">
            <Badge variant="success">
              <Icon name="check" size={12} className="text-success" />
              <Text>Connected</Text>
            </Badge>
            <Text variant="caption" className="text-muted-foreground">
              {connected}
            </Text>
          </View>
        ) : null}
        {s?.chaptarr_url && syncLine ? (
          <Text testID="chaptarr-sync" variant="caption" className={cn(sync?.error ? 'text-destructive' : 'text-muted-foreground')}>
            {syncLine}
          </Text>
        ) : null}
        <NoteText note={note} testID="chaptarr-message" />
      </View>
    </SettingsCard>
  );
}

const SITES: { service: ListService; name: string; where: string; steps: string; secret: 'required' | 'optional' }[] = [
  {
    service: 'anilist',
    name: 'AniList',
    where: 'https://anilist.co/settings/developer',
    steps:
      'On AniList, Settings, Developer, create a client. Its redirect URL must be exactly the one shown here. Paste its ID and secret. If you open this server only at home, the address here still works: the site only sends your browser to it.',
    secret: 'required',
  },
  {
    service: 'mal',
    name: 'MyAnimeList',
    where: 'https://myanimelist.net/apiconfig',
    steps:
      'On MyAnimeList, Account settings, API, create an ID (app type "web"). Its App Redirect URL must be exactly the one shown here. Paste its Client ID, and its secret if it shows one. Signing in with Google on MyAnimeList works too.',
    secret: 'optional',
  },
];

/**
 * Admins register ManhuaReader once on AniList and MyAnimeList; then every reader can link their own
 * account from Settings, Lists. The sites send readers back to the redirect URL, so it must be an
 * address their browsers reach.
 */
export function ListSitesSettings() {
  const { client, handleError } = useSession();
  const [s, setS] = useState<ServerSettings | null>(null);
  const [ids, setIds] = useState<Record<ListService, string>>({ anilist: '', mal: '' });
  const [secrets, setSecrets] = useState<Record<ListService, string>>({ anilist: '', mal: '' });
  const [publicUrl, setPublicUrl] = useState('');
  const [registered, setRegistered] = useState<Record<ListService, string>>({ anilist: '', mal: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const take = useCallback((x: ServerSettings) => {
    setS(x);
    setIds({ anilist: x.lists?.anilist.client_id ?? '', mal: x.lists?.mal.client_id ?? '' });
    setSecrets({ anilist: '', mal: '' });
    setPublicUrl(x.public_url ?? '');
    setRegistered({ anilist: x.lists?.anilist.registered_url ?? '', mal: x.lists?.mal.registered_url ?? '' });
  }, []);

  useEffect(() => {
    client
      ?.settings()
      .then(take)
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError, take]);

  if (s && !s.lists) return null; // a server before 0.9.0

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const next = await client!.updateSettings({
        public_url: publicUrl,
        anilist_client_id: ids.anilist,
        mal_client_id: ids.mal,
        ...(s?.lists?.anilist.registered_url !== undefined ? { anilist_redirect_url: registered.anilist, mal_redirect_url: registered.mal } : {}),
        ...(secrets.anilist.trim() ? { anilist_client_secret: secrets.anilist.trim() } : {}),
        ...(secrets.mal.trim() ? { mal_client_secret: secrets.mal.trim() } : {}),
      });
      take(next);
      setNote({ text: 'Saved. Readers link their accounts in Settings, Lists.', error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="List sites"
      testID="list-sites-settings"
      description="Lets every reader sync their own AniList or MyAnimeList. Register ManhuaReader once on each site. Readers sign in on the site itself; no passwords are kept here.">
      {SITES.map((site) => {
        const cur = s?.lists?.[site.service];
        return (
          <View key={site.service} className="gap-2.5 border-b-hairline border-border py-3">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text variant="ui-strong">{site.name}</Text>
              {cur?.ready ? (
                <Badge variant="success">
                  <Icon name="check" size={12} className="text-success" />
                  <Text>Ready</Text>
                </Badge>
              ) : null}
              <View className="flex-1" />
              <Button title="Open the site" icon="external" variant="link" size="sm" onPress={() => void Linking.openURL(site.where)} />
            </View>
            <Text variant="caption" className="text-muted-foreground">
              {site.steps}
            </Text>
            <Text variant="caption" className="text-muted-foreground">
              Redirect URL to register on {site.name}:
            </Text>
            <Text testID={`redirect-${site.service}`} variant="caption-strong" selectable className="rounded-sm bg-muted px-2 py-1.5">
              {cur?.redirect_url ?? ''}
            </Text>
            {cur?.registered_url !== undefined ? (
              <>
                <Input
                  testID={`${site.service}-redirect`}
                  icon="link"
                  value={registered[site.service]}
                  onChangeText={(v) => setRegistered((x) => ({ ...x, [site.service]: v }))}
                  placeholder="Registered another address? Paste it here"
                  autoCapitalize="none"
                  autoCorrect={false}
                  inputMode="url"
                />
                <Text variant="caption" className="text-muted-foreground">
                  {cur.paste
                    ? `${site.name} won't come back to this server by itself, so readers paste the address or code they get after allowing ManhuaReader.`
                    : `Leave empty to use this server's own address. With any other address, readers paste the address they land on.`}
                </Text>
                {cur.pin_url && registered[site.service] !== cur.pin_url ? (
                  <View className="flex-row">
                    <Button
                      testID={`${site.service}-use-pin`}
                      title="Use AniList's copy-the-code page instead"
                      variant="link"
                      size="sm"
                      onPress={() => setRegistered((x) => ({ ...x, [site.service]: cur.pin_url! }))}
                    />
                  </View>
                ) : null}
              </>
            ) : null}
            <Input
              testID={`${site.service}-client-id`}
              icon="key"
              value={ids[site.service]}
              onChangeText={(v) => setIds((x) => ({ ...x, [site.service]: v }))}
              placeholder={`${site.name} client ID`}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Input
              testID={`${site.service}-client-secret`}
              icon="lock"
              value={secrets[site.service]}
              onChangeText={(v) => setSecrets((x) => ({ ...x, [site.service]: v }))}
              placeholder={
                cur?.client_secret_set
                  ? 'Secret set. Paste a new one to replace it'
                  : site.secret === 'required'
                    ? 'Client secret'
                    : 'Client secret, if it has one'
              }
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
          </View>
        );
      })}
      <View className="gap-2.5 pt-3">
        <Text variant="ui-strong">Address readers use</Text>
        <Text variant="caption" className="text-muted-foreground">
          The redirect URLs of this server use it. Leave empty to use the address you have open now.
        </Text>
        <Input
          testID="public-url"
          icon="link"
          value={publicUrl}
          onChangeText={setPublicUrl}
          placeholder="http://10.10.10.47:8788"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
        />
        <View className="flex-row">
          <Button testID="list-sites-save" title="Save" size="sm" busy={busy} onPress={() => void save()} />
        </View>
        <NoteText note={note} testID="list-sites-message" />
      </View>
    </SettingsCard>
  );
}

export function UsersSettings() {
  const { client, handleError } = useSession();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('reader');
  const [adult, setAdult] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    client
      ?.users()
      .then(setUsers)
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError]);
  useEffect(load, [load]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setNote(null);
    try {
      await fn();
      if (done) setNote({ text: done, error: false });
      load();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  }

  async function add() {
    if (!name.trim()) return setNote({ text: 'Choose a user name.', error: true });
    if (password.length < MIN_PASSWORD) return setNote({ text: `Use at least ${MIN_PASSWORD} characters.`, error: true });
    setAdding(true);
    await act(async () => {
      await client!.addUser({ username: name.trim(), password, role, allow_adult: adult });
      setName('');
      setPassword('');
      setAdult(false);
      setRole('reader');
    }, `${name.trim()} can now sign in. Pass on the password, they can change it in Settings.`);
    setAdding(false);
  }

  return (
    <SettingsCard title="Users" testID="users-settings" description="Everyone who signs in to this ManhuaReader. Each has their own progress and library.">
      {(users ?? []).map((u) => (
        <UserItem key={u.id} u={u} onAct={act} />
      ))}
      <View className="gap-2.5 pt-3">
        <Text variant="ui-strong">Add a user</Text>
        <Input testID="new-user-name" value={name} onChangeText={setName} placeholder="User name" autoCapitalize="none" autoCorrect={false} />
        <Input
          testID="new-user-password"
          value={password}
          onChangeText={setPassword}
          placeholder={`Password, at least ${MIN_PASSWORD} characters`}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
        />
        <View className="flex-row flex-wrap items-center gap-3">
          <Segmented
            label="Role"
            value={role}
            onChange={setRole}
            options={[
              { value: 'reader', label: 'Reader', testID: 'new-user-reader' },
              { value: 'admin', label: 'Admin', testID: 'new-user-admin' },
            ]}
          />
          <View className="flex-row items-center gap-2">
            <Switch testID="new-user-adult" label="May see 18+" value={adult || role === 'admin'} disabled={role === 'admin'} onValueChange={setAdult} />
            <Text variant="ui">May see 18+</Text>
          </View>
        </View>
        <View className="flex-row">
          <Button testID="add-user" title="Add user" icon="user-plus" variant="secondary" size="sm" busy={adding} onPress={() => void add()} />
        </View>
        <NoteText note={note} testID="users-message" />
      </View>
    </SettingsCard>
  );
}

function UserItem({ u, onAct }: { u: UserRow; onAct: (fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const { client } = useSession();
  const [ask, dialog] = useConfirm();
  const [newPassword, setNewPassword] = useState('');
  const [open, setOpen] = useState(false);

  return (
    <View testID={`user-${u.username}`} className="gap-2.5 border-b-hairline border-border py-3">
      {dialog}
      <View className="flex-row flex-wrap items-center gap-3">
        <View className="min-w-[150px] flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text variant="ui-strong">{u.username}</Text>
            <Badge variant={u.admin ? 'solid' : 'outline'} label={u.admin ? 'Admin' : 'Reader'} />
            {u.two_factor ? <Badge variant="outline" label="Two-step" /> : null}
            {u.you ? (
              <Text variant="caption" className="text-muted-foreground">
                you
              </Text>
            ) : null}
          </View>
          <Text variant="caption" className="text-muted-foreground">
            {u.chapters_read} {u.chapters_read === 1 ? 'chapter' : 'chapters'} read, {u.devices} {u.devices === 1 ? 'device' : 'devices'} signed in
          </Text>
        </View>
        <Button testID={`edit-${u.username}`} title={open ? 'Done' : 'Edit'} variant="outline" size="sm" onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        <View className="gap-2.5">
          <View className="flex-row flex-wrap items-center gap-3">
            <Segmented
              label="Role"
              value={u.role}
              onChange={(role) => void onAct(() => client!.updateUser(u.id, { role }))}
              options={[
                { value: 'reader', label: 'Reader', testID: `role-reader-${u.username}` },
                { value: 'admin', label: 'Admin', testID: `role-admin-${u.username}` },
              ]}
            />
            <View className="flex-row items-center gap-2">
              <Switch
                testID={`adult-${u.username}`}
                label="May see 18+"
                value={u.allow_adult}
                disabled={u.admin}
                onValueChange={(v) => void onAct(() => client!.updateUser(u.id, { allow_adult: v }))}
              />
              <Text variant="ui">May see 18+</Text>
            </View>
          </View>
          <View className="flex-row flex-wrap items-center gap-2">
            <Input
              testID={`password-${u.username}`}
              containerClassName="min-w-[200px] flex-1"
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder="New password"
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
            />
            <Button
              title="Set password"
              variant="outline"
              size="sm"
              onPress={() =>
                void onAct(async () => {
                  if (newPassword.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
                  await client!.updateUser(u.id, { password: newPassword });
                  setNewPassword('');
                }, `New password set for ${u.username}. Their devices are signed out.`)
              }
            />
          </View>
          <View className="flex-row flex-wrap gap-2">
            <Button
              title="Sign out their devices"
              variant="outline"
              size="sm"
              onPress={() => void onAct(() => client!.signOutUser(u.id), `${u.username} is signed out everywhere.`)}
            />
            {u.two_factor && !u.you ? (
              <Button
                testID={`reset-two-factor-${u.username}`}
                title="Turn off two-step sign-in"
                variant="outline"
                size="sm"
                onPress={async () => {
                  const ok = await ask({
                    title: `Turn off two-step sign-in for ${u.username}?`,
                    text: 'For when they lost their phone and their recovery codes. They sign in with the password alone until they turn it on again.',
                    ok: 'Turn off',
                  });
                  if (ok) await onAct(() => client!.updateUser(u.id, { reset_two_factor: true }), `Two-step sign-in is off for ${u.username}.`);
                }}
              />
            ) : null}
            {!u.you ? (
              <Button
                testID={`remove-${u.username}`}
                title={`Remove ${u.username}`}
                icon="trash"
                variant="destructive"
                size="sm"
                onPress={async () => {
                  const ok = await ask({
                    title: `Remove ${u.username}?`,
                    text: 'They can no longer sign in, and their reading progress and library are deleted.',
                    ok: 'Remove',
                    destructive: true,
                  });
                  if (!ok) return;
                  await onAct(() => client!.removeUser(u.id), `${u.username} removed.`);
                }}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
