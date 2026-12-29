import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { FolderPicker } from '../FolderPicker';
import { SettingRow, SettingsCard } from '../SettingsCard';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { LibraryKind, LibraryStatus } from '@/domains/library/model/types';
import type { ServerSettings } from '../../model/types';
import type { Unmatched } from '@/domains/series/model/types';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { andList, locale, N_, t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { NoteText, type Note } from './NoteText';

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
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [st, setSt] = useState<LibraryStatus | null>(null);
  const [s, setS] = useState<ServerSettings | null>(null);
  const [todo, setTodo] = useState<Unmatched[] | null>(null);
  const [path, setPath] = useState('');
  const [kind, setKind] = useState<LibraryKind>('comics');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [picking, setPicking] = useState(false);
  const [ask, dialog] = useConfirm();

  const load = useCallback(() => {
    if (!client) return;
    // each shows as soon as it is here: counting a big library takes seconds, its settings don't wait for it (1.51.1)
    const failed = (e: unknown) => setNote({ text: handleError(e), error: true });
    client.settings().then(setS).catch(failed);
    client.libraryStatus().then(setSt).catch(failed);
    client.unmatched().then(setTodo).catch(failed);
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
      {st || note?.error ? null : (
        <View testID="library-loading" className="flex-row py-3">
          <Loader />
        </View>
      )}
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
        {/* no switch before the server says how it stands: one that guessed was one tap from saving the guess (1.51.1) */}
        {s ? <Switch testID="metadata-switch" label={t('Look up details')} value={s.metadata !== false} onValueChange={(v) => void setFlag({ metadata: v })} /> : null}
      </SettingRow>
      <SettingRow title={t('Show 18+ series by default')} description={t('For accounts allowed 18+ that follow the server default. A new account hides 18+ until its reader chooses.')}>
        {s ? (
          <Switch
            testID="adult-default"
            label={t('Show 18+ series by default')}
            value={!!s.show_adult_default}
            onValueChange={(v) => void setFlag({ show_adult_default: v })}
          />
        ) : null}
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
      {todo ? (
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
      ) : null}
    </SettingsCard>
  );
}
