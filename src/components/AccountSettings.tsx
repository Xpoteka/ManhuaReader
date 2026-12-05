/**
 * The signed-in account in Settings (ManhuaScraper 2.3.0 and later, where several people can each have
 * their own account): who you are, whether to show 18+ series (when an admin allows it), and a new
 * password. Older servers only show the name and the sign-out button.
 */
import { KeyRound, LogOut } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import { Me, supportsAccounts } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const MIN_PASSWORD = 8;

type AdultChoice = 'server' | 'show' | 'hide';

const choiceOf = (me: Me): AdultChoice =>
  me.show_adult_choice === true ? 'show' : me.show_adult_choice === false ? 'hide' : 'server';

export function AccountSettings() {
  const { account, client, signOut, updateToken, handleError } = useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const load = useCallback(() => {
    client?.me().then(setMe).catch(() => setMe(null));
  }, [client]);
  useEffect(load, [load]);

  const accounts = supportsAccounts(me);

  async function chooseAdult(choice: AdultChoice) {
    if (!client || !me) return;
    setMessage(null);
    try {
      const next = await client.updateMe(choice === 'server' ? { reset_show_adult: true } : { show_adult: choice === 'show' });
      setMe(next);
    } catch (e) {
      setMessage({ text: handleError(e), error: true });
    }
  }

  async function changePassword() {
    if (!client) return;
    setMessage(null);
    if (!current) return setMessage({ text: 'Enter your current password', error: true });
    if (password.length < MIN_PASSWORD) return setMessage({ text: `The new password needs at least ${MIN_PASSWORD} characters`, error: true });
    if (password !== confirm) return setMessage({ text: 'The two new passwords are not the same', error: true });
    setSaving(true);
    try {
      const res = await client.updateMe({ password, current_password: current });
      if (res.token) await updateToken(res.token, res.username);
      setMe(res);
      setCurrent('');
      setPassword('');
      setConfirm('');
      setMessage({ text: 'Password changed. Your other devices are signed out.', error: false });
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
    <View className="gap-2" testID="account-settings">
      <View className="gap-0.5 px-1">
        <Text className="text-base font-semibold">Account</Text>
        {accounts ? <Text className="text-sm text-muted-foreground">Your reading progress and your library are your own.</Text> : null}
      </View>
      <Card className="gap-0 py-0">
        <View className={cn('flex-row flex-wrap items-center gap-3 px-5 py-3.5', (accounts && me) || message ? 'border-b border-border/70' : '')}>
          <View className="h-10 w-10 items-center justify-center rounded-full bg-primary/15">
            <Text className="text-base font-bold uppercase text-primary">{(name ?? 'o').slice(0, 1)}</Text>
          </View>
          <View className="min-w-[140px] flex-1 gap-0.5">
            <Text testID="account-name" className="text-[15px] font-medium">
              {name ?? 'Logins are off on this server'}
            </Text>
            {name ? (
              <Text className="text-xs text-muted-foreground">{role === 'admin' ? 'Admin' : role === 'reader' ? 'Reader' : 'Signed in'}</Text>
            ) : null}
          </View>
          <Button testID="sign-out" title="Sign out" icon={LogOut} variant="outline" size="sm" onPress={() => void signOut()} />
        </View>

        {accounts && me ? (
          <View className={cn('flex-row flex-wrap items-center gap-3 px-5 py-3.5', me.can_change_password && 'border-b border-border/70')}>
            <View className="min-w-[160px] flex-1 gap-0.5">
              <Text className="text-[15px] font-medium">18+ series</Text>
              <Text className="text-xs text-muted-foreground">
                {me.allow_adult
                  ? `${me.show_adult ? 'Shown' : 'Hidden'} now. “ManhuaScraper” follows its Show 18+ content setting.`
                  : 'Hidden. An admin can allow them for your account.'}
              </Text>
            </View>
            {me.allow_adult ? (
              <Segmented
                value={choiceOf(me)}
                onChange={(k) => void chooseAdult(k)}
                options={(['server', 'show', 'hide'] as AdultChoice[]).map((k) => ({
                  value: k,
                  label: k === 'server' ? 'ManhuaScraper' : k === 'show' ? 'Show' : 'Hide',
                  testID: `adult-${k}`,
                }))}
              />
            ) : null}
          </View>
        ) : null}

        {accounts && me?.can_change_password ? (
          <View className="gap-2.5 px-5 py-4">
            <Text className="text-[15px] font-medium">Change password</Text>
            <Input
              testID="current-password"
              icon={KeyRound}
              value={current}
              onChangeText={setCurrent}
              placeholder="Current password"
              secureTextEntry
              autoCapitalize="none"
              textContentType="password"
              autoComplete="current-password"
            />
            <Input
              testID="new-password"
              value={password}
              onChangeText={setPassword}
              placeholder={`New password (at least ${MIN_PASSWORD} characters)`}
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="new-password"
            />
            <Input
              testID="confirm-password"
              value={confirm}
              onChangeText={setConfirm}
              placeholder="Repeat the new password"
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="new-password"
              onSubmitEditing={() => void changePassword()}
            />
            <View className="flex-row">
              <Button testID="change-password" title="Change password" variant="secondary" busy={saving} onPress={() => void changePassword()} />
            </View>
          </View>
        ) : null}

        {message ? (
          <Text testID="account-message" className={cn('px-5 pb-4 text-sm', message.error ? 'text-destructive' : 'text-muted-foreground')}>
            {message.text}
          </Text>
        ) : null}
      </Card>
    </View>
  );
}
