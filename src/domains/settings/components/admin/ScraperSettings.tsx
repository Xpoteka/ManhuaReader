import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { SettingsCard } from '../SettingsCard';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Text } from '@/shared/ui/atoms/text';
import type { ServerSettings } from '../../model/types';
import { useSession } from '@/shared/session/session';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { NoteText, type Note } from './NoteText';

/** ManhuaScraper, optional: requests for new series, what is still downloading, the release calendar. */
export function ScraperSettings() {
  useLanguageStamp(); // its texts follow the language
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
        setUrl((typed) => typed || x.scraper_url); // what is being typed stays, however late the answer is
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
