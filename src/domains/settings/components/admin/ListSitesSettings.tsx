import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { SettingsCard } from '../SettingsCard';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Text } from '@/shared/ui/atoms/text';
import type { ListService } from '@/domains/lists/model/types';
import type { ServerSettings } from '../../model/types';
import { useSession } from '@/shared/session/session';
import { N_, t, translated } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { NoteText, type Note } from './NoteText';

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
  useLanguageStamp(); // its texts follow the language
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
      .then((x) => {
        setS(x);
        // what is being typed stays, however late the answer is (1.50.0)
        setIds((typed) => ({ anilist: typed.anilist || (x.lists?.anilist.client_id ?? ''), mal: typed.mal || (x.lists?.mal.client_id ?? '') }));
        setPublicUrl((typed) => typed || (x.public_url ?? ''));
        setRegistered((typed) => ({ anilist: typed.anilist || (x.lists?.anilist.registered_url ?? ''), mal: typed.mal || (x.lists?.mal.registered_url ?? '') }));
      })
      .catch((e) => setNote({ text: handleError(e), error: true }));
  }, [client, handleError]);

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
