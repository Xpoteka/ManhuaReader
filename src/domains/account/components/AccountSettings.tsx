/**
 * The signed-in account in Settings: who you are, whether to show 18+ series (when an admin allows
 * it), and a new password. Accounts live on the ManhuaReader server.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { Avatar } from '@/domains/shell/components/AppNav';
import { SettingRow, SettingsCard } from '@/domains/settings/components/SettingsCard';
import { Button } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { Me } from '../model/types';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

const MIN_PASSWORD = 8;

type AdultChoice = 'server' | 'show' | 'hide';

const choiceOf = (me: Me): AdultChoice => (me.show_adult_choice === true ? 'show' : me.show_adult_choice === false ? 'hide' : 'server');

export function AccountSettings() {
  useLanguageStamp(); // its texts follow the language
  const { account, client, signOut, updateToken, handleError } = useSession();
  const { me, setMe, setShowAdult } = useMe();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const accounts = !!me;

  async function chooseAdult(choice: AdultChoice) {
    if (!client || !me) return;
    setMessage(null);
    try {
      await setShowAdult(choice === 'server' ? null : choice === 'show');
    } catch (e) {
      setMessage({ text: handleError(e), error: true });
    }
  }

  async function changePassword() {
    if (!client) return;
    setMessage(null);
    if (!current) return setMessage({ text: t('Enter your current password.'), error: true });
    if (password.length < MIN_PASSWORD) return setMessage({ text: t('Use at least {MIN_PASSWORD} characters.', { MIN_PASSWORD }), error: true });
    if (password !== confirm) return setMessage({ text: t('The two new passwords are not the same.'), error: true });
    setSaving(true);
    try {
      const res = await client.updateMe({ password, current_password: current });
      if (res.token) await updateToken(res.token, res.username);
      setMe(res);
      setCurrent('');
      setPassword('');
      setConfirm('');
      setMessage({ text: t('Password changed. Your other devices are signed out.'), error: false });
    } catch (e) {
      // 400 is a wrong current password: say so, don't sign out
      setMessage({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setSaving(false);
    }
  }

  const role = me?.role ?? account?.role;
  const name = account?.username;

  return (
    <SettingsCard testID="account-settings" title={t('Account')} description={accounts ? t('Your reading progress and your library are your own.') : undefined}>
      <View className={cn('flex-row items-center gap-3 py-3', ((accounts && me) || message) && 'border-b-hairline border-border')}>
        <Avatar name={name} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text testID="account-name" variant="ui-strong">
            {name ?? t('Signed in')}
          </Text>
          {name ? (
            <Text variant="caption" className="text-muted-foreground">
              {role === 'admin' ? t('Admin') : role === 'reader' ? t('Reader') : t('Signed in')}
            </Text>
          ) : null}
        </View>
        <Button testID="sign-out" title={t('Sign out')} icon="sign-out" variant="outline" size="sm" onPress={() => void signOut()} />
      </View>

      {accounts && me ? (
        <SettingRow
          title={t('18+ series')}
          below={me.allow_adult}
          last={!me.can_change_password && !message}
          description={
            me.allow_adult
              ? `${me.show_adult ? t('Shown now.') : t('Hidden now.')} ${me.server_shows_adult ? t('Server default follows what an admin set for everyone, which is shown.') : t('Server default follows what an admin set for everyone, which is hidden.')}`
              : t('Hidden. An admin can allow them for your account.')
          }>
          {me.allow_adult ? (
            <Segmented
              label={t('18+ series')}
              value={choiceOf(me)}
              onChange={(k) => void chooseAdult(k)}
              options={(['server', 'show', 'hide'] as AdultChoice[]).map((k) => ({
                value: k,
                label: k === 'server' ? t('Server default') : k === 'show' ? t('Show') : t('Hide'),
                testID: `adult-${k}`,
              }))}
            />
          ) : null}
        </SettingRow>
      ) : null}

      {accounts && me?.can_change_password ? (
        <View className="gap-2.5 pt-3">
          <Text variant="ui-strong">{t('Change password')}</Text>
          <Input
            testID="current-password"
            icon="key"
            value={current}
            onChangeText={setCurrent}
            placeholder={t('Current password')}
            secureTextEntry
            autoCapitalize="none"
            textContentType="password"
            autoComplete="current-password"
          />
          <Input
            testID="new-password"
            value={password}
            onChangeText={setPassword}
            placeholder={t('New password, at least {MIN_PASSWORD} characters', { MIN_PASSWORD })}
            secureTextEntry
            autoCapitalize="none"
            textContentType="newPassword"
            autoComplete="new-password"
          />
          <Input
            testID="confirm-password"
            value={confirm}
            onChangeText={setConfirm}
            placeholder={t('Repeat the new password')}
            secureTextEntry
            autoCapitalize="none"
            textContentType="newPassword"
            autoComplete="new-password"
            onSubmitEditing={() => void changePassword()}
          />
          <View className="flex-row">
            <Button testID="change-password" title={t('Change password')} variant="secondary" busy={saving} onPress={() => void changePassword()} />
          </View>
        </View>
      ) : null}

      {message ? (
        <Text testID="account-message" variant="ui" className={cn('pt-3', message.error ? 'text-destructive' : 'text-muted-foreground')}>
          {message.text}
        </Text>
      ) : null}
    </SettingsCard>
  );
}
