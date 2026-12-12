/**
 * Admin-only parts of Settings: the library folders and metadata, the optional connection to
 * ManhuaScraper, the list sites and the accounts. Everything is kept on the ManhuaReader server.
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { FolderPicker } from './FolderPicker';
import { SettingRow, SettingsCard } from './SettingsCard';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { LibraryKind, LibraryStatus } from '@/domains/library/model/types';
import type { ListService } from '@/domains/lists/model/types';
import type { Role, UserRow } from '@/domains/account/model/types';
import type { ServerSettings } from '../model/types';
import type { Unmatched } from '@/domains/series/model/types';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { andList, locale, N_, t, tn, translated } from '@/shared/i18n/i18n';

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
  const parts = [tn('{n} series', c.series), tn('{n} chapters', c.chapters)];
  if (st.metadata && c.pending) parts.push(tn('{n} still to look up', c.pending));
  if (st.metadata && c.unmatched) parts.push(tn('{n} without a match', c.unmatched));
  if (c.orphan_progress) parts.push(tn('progress for {n} chapters not in the folders', c.orphan_progress));
  return parts.join(', ');
}

/** "12 books and 3 audiobooks, last read 07/12/2026, 10:20:00" (1.6.0). */
function booksLine(st: LibraryStatus): string | null {
  if (!st.libraries.some((l) => l.kind === 'books')) return null;
  const b = st.books_scan;
  if (b?.running) return t('Reading the books folders…');
  if (b?.error) return b.error;
  const what = andList([tn('{n} books', st.counts.ebooks ?? 0), tn('{n} audiobooks', st.counts.audiobooks ?? 0)]);
  return b?.finished_at ? t('Books: {what}, last read {date}.', { what, date: new Date(b.finished_at).toLocaleString(locale()) }) : t('Books: {what}.', { what });
}

const KIND_WORDS: Record<LibraryKind, string> = { comics: N_('Manhua'), books: N_('Books and audiobooks') };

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
        throw new Error(kind === 'books' ? t('Type the folder as the server sees it, like /books.') : t('Type the folder as the server sees it, like /library.'));
      setSt(await client!.addLibrary(folder.trim(), kind));
      setPath('');
      setPicking(false);
      return t('Added {folder}. Reading it now.', { folder: folder.trim() });
    });
  const scan = () =>
    run('scan', async () => {
      setSt(await client!.scanLibrary());
      return t('Reading the folders again. New and changed series show up as they are found.');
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
      ? t('Reading the folders… {folders} so far', { folders: st.scan.folders })
      : st.scan.error
        ? st.scan.error
        : st.scan.finished_at
          ? t('Last read {date}: {countText}.', { date: new Date(st.scan.finished_at).toLocaleString(locale()), countText: countText(st) })
          : countText(st)
    : '';

  return (
    <SettingsCard
      title={t('Library')}
      testID="library-settings"
      description={t('The folders this server reads from. Manhua: a folder per series, with CBZ or ZIP files or folders of pictures. Books and audiobooks: a folder per book, with EPUB, PDF, M4B or MP3 files (the way Chaptarr, Readarr and Audiobookshelf keep them). Any tool can write into them.')}>
      {dialog}
      {(st?.libraries ?? []).map((l) => (
        <View key={l.id} testID={`library-${l.id}`} className="flex-row items-center gap-3 border-b-hairline border-border py-3">
          <Icon name={l.kind === 'books' ? 'book' : 'drive'} size={16} className="text-muted-foreground" />
          <View className="min-w-0 flex-1">
            <Text variant="ui" selectable>
              {l.path}
            </Text>
            <Text variant="caption" className="text-muted-foreground">
              {t(KIND_WORDS[l.kind ?? 'comics'])}
            </Text>
          </View>
          <Button
            title={t('Remove')}
            variant="link"
            size="sm"
            onPress={async () => {
              const ok = await ask({
                title: t('Stop reading {path}?', { path: l.path }),
                text:
                  l.kind === 'books'
                    ? t('Its books disappear from the app; the files stay where they are. Added back within 30 days, everyone picks up where they were.')
                    : t('Its series disappear from the app; the files stay where they are. Added back within 30 days, everything picks up where it was.'),
                ok: t('Remove'),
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
              <Text variant="ui-strong" className="min-w-0 flex-1">{t('Add a library')}</Text>
              <Button testID="library-pick-close" title={t('Cancel')} variant="link" size="sm" onPress={() => setPicking(false)} />
            </View>
            <Segmented
              size="sm"
              label={t('What the folder holds')}
              value={kind}
              onChange={setKind}
              options={[
                { value: 'comics', label: t('Manhua'), testID: 'library-kind-comics' },
                { value: 'books', label: t('Books and audiobooks'), testID: 'library-kind-books' },
              ]}
            />
            <FolderPicker kind={kind} busy={busy === 'add'} onAdd={(p) => void add(p)} />
            <Text variant="caption" className="text-muted-foreground">{t('Not listed? ManhuaReader runs in a container and only sees the folders mounted into it. Add the folder as a volume in its YAML (on TrueNAS: Apps, ManhuaReader, Edit), like {v}, restart the app, and it shows up here. Or type a folder it sees:', { v: '"- /mnt/pool/manga2:/manga2:ro"' })}</Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Input
                testID="library-path"
                icon="drive"
                containerClassName="min-w-[200px] flex-1"
                value={path}
                onChangeText={setPath}
                placeholder={
                  kind === 'books'
                    ? t('The books folder on the server, like /books')
                    : st?.libraries.length
                      ? t('Another folder, like /library2')
                      : t('The folder on the server, like /library')
                }
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Button testID="library-add" title={t('Add folder')} icon="plus" variant="outline" size="sm" busy={busy === 'add'} onPress={() => void add()} />
            </View>
          </>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-2">
          {picking ? null : (
            <Button
              testID="library-new"
              title={t('Add a library')}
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
            title={t('Read the folders now')}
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
      <SettingRow title={t('Look up details')} description={t('Covers, descriptions, tags and cast from AniList, MangaUpdates and MangaDex, a few series a minute.')}>
        <Switch testID="metadata-switch" label={t('Look up details')} value={s?.metadata !== false} onValueChange={(v) => void setFlag({ metadata: v })} />
      </SettingRow>
      <SettingRow title={t('Show 18+ series by default')} description={t('For accounts allowed 18+ that did not choose themselves.')}>
        <Switch
          testID="adult-default"
          label={t('Show 18+ series by default')}
          value={!!s?.show_adult_default}
          onValueChange={(v) => void setFlag({ show_adult_default: v })}
        />
      </SettingRow>
      {s?.library_hook ? (
        <View className="gap-2 border-b-hairline border-border py-3">
          <Text variant="ui-strong">{t('New chapters at once')}</Text>
          <Text variant="caption" className="text-muted-foreground">{t('Optional. Paste these into ManhuaScraper, Settings, Reader apps, so each download shows up right away. For Chaptarr: Settings, Connect, add a Webhook with this address, any user name, and the secret as the password. Without them the folders are read every 15 minutes.')}</Text>
          <Text testID="library-hook-url" variant="caption-strong" selectable className="rounded-sm bg-muted px-2 py-1.5">
            {s.library_hook.url}
          </Text>
          <View className="flex-row items-center gap-2">
            <Text testID="library-hook-secret" variant="caption-strong" selectable className="min-w-0 flex-1 rounded-sm bg-muted px-2 py-1.5">
              {showSecret ? s.library_hook.secret : '••••••••••••••••'}
            </Text>
            <Button title={showSecret ? t('Hide') : t('Show secret')} variant="link" size="sm" onPress={() => setShowSecret(!showSecret)} />
          </View>
        </View>
      ) : null}
      <View className="gap-1 pt-3" testID="needs-match">
        <Text variant="ui-strong">{todo.length ? t('Needs a match ({n})', { n: todo.length }) : t('Needs a match')}</Text>
        <Text variant="caption" className="text-muted-foreground">
          {todo.length
            ? t('Series no site was sure about. Open one and choose Fix match from its menu.')
            : t('Every series found its details, or is still waiting for its turn.')}
        </Text>
        {todo.slice(0, 20).map((u) => (
          <Button key={u.series_id} title={u.title} variant="link" size="sm" className="self-start" onPress={() => router.push(`/series/${u.series_id}`)} />
        ))}
        {todo.length > 20 ? (
          <Text variant="caption" className="text-muted-foreground">
            {tn('and {n} more', todo.length - 20)}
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
      if (!next.scraper_url) return t('Saved. Requests and the calendar are off.');
      const answer = await client!.testScraper();
      setConnected(t('ManhuaScraper {version}', { version: answer.version }));
      return t('Saved.');
    });
  const test = () =>
    run('test', async () => {
      const answer = await client!.testScraper();
      setConnected(t('ManhuaScraper {version}', { version: answer.version }));
      return t('Connected to ManhuaScraper {version}.', { version: answer.version });
    });

  return (
    <SettingsCard
      title={t('ManhuaScraper (optional)')}
      testID="scraper-settings"
      description={t('Not needed to read. Connected, readers can ask for new series, and series pages show what is still downloading and when the next chapter is expected.')}>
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
          placeholder={s?.scraper_api_key_set ? t('API key set, ending {scraper_api_key_hint}', { scraper_api_key_hint: s.scraper_api_key_hint }) : t('API key, from ManhuaScraper Settings, Security')}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View className="flex-row flex-wrap gap-2">
          <Button testID="scraper-save" title={t('Save')} size="sm" busy={busy === 'save'} onPress={() => void save()} />
          <Button testID="scraper-test" title={t('Test')} icon="plug" variant="outline" size="sm" busy={busy === 'test'} onPress={() => void test()} />
        </View>
        {connected ? (
          <View className="flex-row flex-wrap items-center gap-2" testID="scraper-connected">
            <Badge variant="success">
              <Icon name="check" size={12} className="text-success" />
              <Text>{t('Connected')}</Text>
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
    const answer = await client!.testChaptarr();
    setConnected(`${answer.app || 'Chaptarr'} ${answer.version}`);
    // the books are matched in the background: look again in a moment
    setTimeout(load, 4000);
    return t('Connected to {app} {version}. Matching your books with it now.', { app: answer.app || 'Chaptarr', version: answer.version });
  };
  const save = () =>
    run('save', async () => {
      const next = await client!.updateSettings({ chaptarr_url: url, ...(key.trim() ? { chaptarr_api_key: key.trim() } : {}) });
      setS(next);
      setUrl(next.chaptarr_url ?? '');
      setKey('');
      if (!next.chaptarr_url) return t('Saved. Chaptarr is off; the books folders are still read.');
      return check();
    });
  const test = () => run('test', check);

  const sync = st?.chaptarr;
  const syncLine = sync?.error
    ? t('Last try: {error}', { error: sync.error })
    : sync?.at
      ? tn('Last matched {date}: {n} books found in Chaptarr.', sync.matched, { date: new Date(sync.at).toLocaleString(locale()) })
      : null;

  return (
    <SettingsCard
      title={t('Chaptarr (optional)')}
      testID="chaptarr-settings"
      description={t('Not needed to read: the books folders are read without it. Connected, books and audiobooks can be asked for (it searches for them and downloads them), books it downloaded get its titles, series and covers, and the Calendar shows the books it expects.')}>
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
          placeholder={s?.chaptarr_api_key_set ? t('API key set, ending {chaptarr_api_key_hint}', { chaptarr_api_key_hint: s.chaptarr_api_key_hint ?? '' }) : t('API key, from Chaptarr Settings, General')}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View className="flex-row flex-wrap gap-2">
          <Button testID="chaptarr-save" title={t('Save')} size="sm" busy={busy === 'save'} onPress={() => void save()} />
          <Button
            testID="chaptarr-test"
            title={t('Test')}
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
              <Text>{t('Connected')}</Text>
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

const SITES: { service: ListService; name: string; where: string; steps: string; secret: 'required' | 'optional' }[] = translated([
  {
    service: 'anilist',
    name: 'AniList',
    where: 'https://anilist.co/settings/developer',
    steps:
      N_('On AniList, Settings, Developer, create a client. Its redirect URL must be exactly the one shown here. Paste its ID and secret. If you open this server only at home, the address here still works: the site only sends your browser to it.'),
    secret: 'required',
  },
  {
    service: 'mal',
    name: 'MyAnimeList',
    where: 'https://myanimelist.net/apiconfig',
    steps:
      N_('On MyAnimeList, Account settings, API, create an ID (app type "web"). Its App Redirect URL must be exactly the one shown here. Paste its Client ID, and its secret if it shows one. Signing in with Google on MyAnimeList works too.'),
    secret: 'optional',
  },
], ['steps']);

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
      setNote({ text: t('Saved. Readers link their accounts in Settings, Lists.'), error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title={t('List sites')}
      testID="list-sites-settings"
      description={t('Lets every reader sync their own AniList or MyAnimeList. Register ManhuaReader once on each site. Readers sign in on the site itself; no passwords are kept here.')}>
      {SITES.map((site) => {
        const cur = s?.lists?.[site.service];
        return (
          <View key={site.service} className="gap-2.5 border-b-hairline border-border py-3">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text variant="ui-strong">{site.name}</Text>
              {cur?.ready ? (
                <Badge variant="success">
                  <Icon name="check" size={12} className="text-success" />
                  <Text>{t('Ready')}</Text>
                </Badge>
              ) : null}
              <View className="flex-1" />
              <Button title={t('Open the site')} icon="external" variant="link" size="sm" onPress={() => void Linking.openURL(site.where)} />
            </View>
            <Text variant="caption" className="text-muted-foreground">
              {site.steps}
            </Text>
            <Text variant="caption" className="text-muted-foreground">{t('Redirect URL to register on {name}:', { name: site.name })}</Text>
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
                  placeholder={t('Registered another address? Paste it here')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  inputMode="url"
                />
                <Text variant="caption" className="text-muted-foreground">
                  {cur.paste
                    ? t('{name} won\'t come back to this server by itself, so readers paste the address or code they get after allowing ManhuaReader.', { name: site.name })
                    : t('Leave empty to use this server\'s own address. With any other address, readers paste the address they land on.')}
                </Text>
                {cur.pin_url && registered[site.service] !== cur.pin_url ? (
                  <View className="flex-row">
                    <Button
                      testID={`${site.service}-use-pin`}
                      title={t('Use AniList\'s copy-the-code page instead')}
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
              placeholder={t('{name} client ID', { name: site.name })}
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
                  ? t('Secret set. Paste a new one to replace it')
                  : site.secret === 'required'
                    ? t('Client secret')
                    : t('Client secret, if it has one')
              }
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
          </View>
        );
      })}
      <View className="gap-2.5 pt-3">
        <Text variant="ui-strong">{t('Address readers use')}</Text>
        <Text variant="caption" className="text-muted-foreground">{t('The redirect URLs of this server use it. Leave empty to use the address you have open now.')}</Text>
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
          <Button testID="list-sites-save" title={t('Save')} size="sm" busy={busy} onPress={() => void save()} />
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
    if (!name.trim()) return setNote({ text: t('Choose a user name.'), error: true });
    if (password.length < MIN_PASSWORD) return setNote({ text: t('Use at least {MIN_PASSWORD} characters.', { MIN_PASSWORD }), error: true });
    setAdding(true);
    await act(async () => {
      await client!.addUser({ username: name.trim(), password, role, allow_adult: adult });
      setName('');
      setPassword('');
      setAdult(false);
      setRole('reader');
    }, t('{name} can now sign in. Pass on the password, they can change it in Settings.', { name: name.trim() }));
    setAdding(false);
  }

  return (
    <SettingsCard title={t('Users')} testID="users-settings" description={t('Everyone who signs in to this ManhuaReader. Each has their own progress and library.')}>
      {(users ?? []).map((u) => (
        <UserItem key={u.id} u={u} onAct={act} />
      ))}
      <View className="gap-2.5 pt-3">
        <Text variant="ui-strong">{t('Add a user')}</Text>
        <Input testID="new-user-name" value={name} onChangeText={setName} placeholder={t('User name')} autoCapitalize="none" autoCorrect={false} />
        <Input
          testID="new-user-password"
          value={password}
          onChangeText={setPassword}
          placeholder={t('Password, at least {MIN_PASSWORD} characters', { MIN_PASSWORD })}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
        />
        <View className="flex-row flex-wrap items-center gap-3">
          <Segmented
            label={t('Role')}
            value={role}
            onChange={setRole}
            options={[
              { value: 'reader', label: t('Reader'), testID: 'new-user-reader' },
              { value: 'admin', label: t('Admin'), testID: 'new-user-admin' },
            ]}
          />
          <View className="flex-row items-center gap-2">
            <Switch testID="new-user-adult" label={t('May see 18+')} value={adult || role === 'admin'} disabled={role === 'admin'} onValueChange={setAdult} />
            <Text variant="ui">{t('May see 18+')}</Text>
          </View>
        </View>
        <View className="flex-row">
          <Button testID="add-user" title={t('Add user')} icon="user-plus" variant="secondary" size="sm" busy={adding} onPress={() => void add()} />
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
            <Badge variant={u.admin ? 'solid' : 'outline'} label={u.admin ? t('Admin') : t('Reader')} />
            {u.two_factor ? <Badge variant="outline" label={t('Two-step')} /> : null}
            {u.you ? (
              <Text variant="caption" className="text-muted-foreground">{t('you')}</Text>
            ) : null}
          </View>
          <Text variant="caption" className="text-muted-foreground">
            {tn('{n} chapters read', u.chapters_read)}, {tn('{n} devices signed in', u.devices)}
          </Text>
        </View>
        <Button testID={`edit-${u.username}`} title={open ? t('Done') : t('Edit')} variant="outline" size="sm" onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        <View className="gap-2.5">
          <View className="flex-row flex-wrap items-center gap-3">
            <Segmented
              label={t('Role')}
              value={u.role}
              onChange={(role) => void onAct(() => client!.updateUser(u.id, { role }))}
              options={[
                { value: 'reader', label: t('Reader'), testID: `role-reader-${u.username}` },
                { value: 'admin', label: t('Admin'), testID: `role-admin-${u.username}` },
              ]}
            />
            <View className="flex-row items-center gap-2">
              <Switch
                testID={`adult-${u.username}`}
                label={t('May see 18+')}
                value={u.allow_adult}
                disabled={u.admin}
                onValueChange={(v) => void onAct(() => client!.updateUser(u.id, { allow_adult: v }))}
              />
              <Text variant="ui">{t('May see 18+')}</Text>
            </View>
          </View>
          <View className="flex-row flex-wrap items-center gap-2">
            <Input
              testID={`password-${u.username}`}
              containerClassName="min-w-[200px] flex-1"
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder={t('New password')}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
            />
            <Button
              title={t('Set password')}
              variant="outline"
              size="sm"
              onPress={() =>
                void onAct(async () => {
                  if (newPassword.length < MIN_PASSWORD) throw new Error(t('Use at least {MIN_PASSWORD} characters.', { MIN_PASSWORD }));
                  await client!.updateUser(u.id, { password: newPassword });
                  setNewPassword('');
                }, t('New password set for {username}. Their devices are signed out.', { username: u.username }))
              }
            />
          </View>
          <View className="flex-row flex-wrap gap-2">
            <Button
              title={t('Sign out their devices')}
              variant="outline"
              size="sm"
              onPress={() => void onAct(() => client!.signOutUser(u.id), t('{username} is signed out everywhere.', { username: u.username }))}
            />
            {u.two_factor && !u.you ? (
              <Button
                testID={`reset-two-factor-${u.username}`}
                title={t('Turn off two-step sign-in')}
                variant="outline"
                size="sm"
                onPress={async () => {
                  const ok = await ask({
                    title: t('Turn off two-step sign-in for {username}?', { username: u.username }),
                    text: t('For when they lost their phone and their recovery codes. They sign in with the password alone until they turn it on again.'),
                    ok: t('Turn off'),
                  });
                  if (ok) await onAct(() => client!.updateUser(u.id, { reset_two_factor: true }), t('Two-step sign-in is off for {username}.', { username: u.username }));
                }}
              />
            ) : null}
            {!u.you ? (
              <Button
                testID={`remove-${u.username}`}
                title={t('Remove {username}', { username: u.username })}
                icon="trash"
                variant="destructive"
                size="sm"
                onPress={async () => {
                  const ok = await ask({
                    title: t('Remove {username}?', { username: u.username }),
                    text: t('They can no longer sign in, and their reading progress and library are deleted.'),
                    ok: t('Remove'),
                    destructive: true,
                  });
                  if (!ok) return;
                  await onAct(() => client!.removeUser(u.id), t('{username} removed.', { username: u.username }));
                }}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
