import { useCallback, useEffect, useState, useRef } from 'react';
import { View } from 'react-native';

import { SettingRow, SettingsCard } from '../SettingsCard';
import { Badge } from '@/shared/ui/atoms/badge';
import { FilterChip } from '@/shared/ui/molecules/segmented';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { LibraryStatus } from '@/domains/library/model/types';
import type { ServerSettings, SettingsUpdate } from '../../model/types';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { LANGUAGES, locale, t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { NoteText, type Note } from './NoteText';

/**
 * Chaptarr, optional (1.6.0): better titles, series and covers for books it downloaded, and the books it
 * expects on the Calendar. The books folders are read without it.
 */
export function ChaptarrSettings() {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [s, setS] = useState<ServerSettings | null>(null);
  const [st, setSt] = useState<LibraryStatus | null>(null);
  const [url, setUrl] = useState('');
  const saved = useRef(''); // the address the server has
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [connected, setConnected] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!client) return;
    Promise.all([client.settings(), client.libraryStatus()])
      .then(([x, y]) => {
        setS(x);
        // what is being typed stays, however late the answer is (1.50.0)
        const kept = saved.current;
        saved.current = x.chaptarr_url ?? '';
        setUrl((typed) => (typed === kept ? (x.chaptarr_url ?? '') : typed));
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
      saved.current = next.chaptarr_url ?? '';
      setUrl(saved.current);
      setKey('');
      if (!next.chaptarr_url) return t('Saved. Chaptarr is off; the books folders are still read.');
      return check();
    });
  const test = () => run('test', check);
  const change = async (what: SettingsUpdate) => {
    try {
      setS(await client!.updateSettings(what));
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  };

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
        {s?.chaptarr_url && s.book_language !== undefined ? (
          <SettingRow
            below
            title={t('Language of books')}
            description={
              s.book_language
                ? t('Books written in English are looked for in English, all others in the language chosen here. An author with one language set in Chaptarr keeps it.')
                : t('Chaptarr picks the language. Choose one, and books written in English are looked for in English, all others in that language.')
            }>
            <FilterChip testID="book-language-any" label={t('Chaptarr picks')} active={!s.book_language} onPress={() => void change({ book_language: '' })} />
            {LANGUAGES.map((l) => (
              <FilterChip key={l.code} testID={`book-language-${l.code}`} label={l.name} active={s.book_language === l.code} onPress={() => void change({ book_language: l.code })} />
            ))}
          </SettingRow>
        ) : null}
        {s?.chaptarr_url && s.whole_author !== undefined ? (
          <SettingRow
            title={t('Look for the whole author')}
            description={
              s.whole_author && s.whole_author_waiting
                ? tn('{n} books are waiting to be looked for, one every five minutes.', s.whole_author_waiting)
                : t('When a book is asked for, all books and audiobooks by its author in the same language are looked for too. This can download a lot.')
            }>
            <Switch testID="whole-author" label={t('Look for the whole author')} value={s.whole_author} onValueChange={(v) => void change({ whole_author: v })} />
          </SettingRow>
        ) : null}
        <NoteText note={note} testID="chaptarr-message" />
      </View>
    </SettingsCard>
  );
}
