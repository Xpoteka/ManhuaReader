/**
 * The signed-in account in Settings (ManhuaScraper 2.3.0 and later, where several people can each have
 * their own account): who you are, whether to show 18+ series (when an admin allows it), and a new
 * password. Older servers only show the name and the sign-out button.
 */
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, T } from '@/components/ui';
import { Me, supportsAccounts } from '@/lib/api';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';

const MIN_PASSWORD = 8;

type AdultChoice = 'server' | 'show' | 'hide';

const choiceOf = (me: Me): AdultChoice =>
  me.show_adult_choice === true ? 'show' : me.show_adult_choice === false ? 'hide' : 'server';

export function AccountSettings() {
  const c = useColors();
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

  const input = [styles.input, { backgroundColor: c.bg, borderColor: c.border, color: c.text }];
  const role = me?.role ?? account?.role;

  return (
    <View style={{ gap: 6 }} testID="account-settings">
      <T bold muted size={13} style={{ textTransform: 'uppercase', marginLeft: 4 }}>
        Account
      </T>
      <View style={[styles.card, { backgroundColor: c.card }]}>
        <View style={styles.row}>
          <View style={{ flex: 1, minWidth: 160 }}>
            <T testID="account-name">{account?.username ?? 'Logins are off on this server'}</T>
            {account?.username ? (
              <T muted size={13}>
                {role === 'admin' ? 'Admin' : role === 'reader' ? 'Reader' : 'Signed in'}
                {accounts ? ' · your reading progress is your own' : ''}
              </T>
            ) : null}
          </View>
          <Button testID="sign-out" title="Sign out" kind="ghost" onPress={() => void signOut()} />
        </View>

        {accounts && me ? (
          <View style={styles.row}>
            <View style={{ flex: 1, minWidth: 160 }}>
              <T>18+ series</T>
              <T muted size={13}>
                {me.allow_adult
                  ? `${me.show_adult ? 'Shown' : 'Hidden'} now. “ManhuaScraper” follows its Show 18+ content setting.`
                  : 'Hidden. An admin can allow them for your account.'}
              </T>
            </View>
            {me.allow_adult ? (
              <View style={styles.controls}>
                {(['server', 'show', 'hide'] as AdultChoice[]).map((k) => (
                  <Chip
                    key={k}
                    testID={`adult-${k}`}
                    label={k === 'server' ? 'ManhuaScraper' : k === 'show' ? 'Show' : 'Hide'}
                    active={choiceOf(me) === k}
                    onPress={() => void chooseAdult(k)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {accounts && me?.can_change_password ? (
          <View style={[styles.row, { alignItems: 'stretch', flexDirection: 'column' }]}>
            <T>Change password</T>
            <TextInput
              testID="current-password"
              style={input}
              value={current}
              onChangeText={setCurrent}
              placeholder="Current password"
              placeholderTextColor={c.muted}
              secureTextEntry
              autoCapitalize="none"
              textContentType="password"
              autoComplete="current-password"
            />
            <TextInput
              testID="new-password"
              style={input}
              value={password}
              onChangeText={setPassword}
              placeholder={`New password (at least ${MIN_PASSWORD} characters)`}
              placeholderTextColor={c.muted}
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="new-password"
            />
            <TextInput
              testID="confirm-password"
              style={input}
              value={confirm}
              onChangeText={setConfirm}
              placeholder="Repeat the new password"
              placeholderTextColor={c.muted}
              secureTextEntry
              autoCapitalize="none"
              textContentType="newPassword"
              autoComplete="new-password"
              onSubmitEditing={() => void changePassword()}
            />
            <View style={{ flexDirection: 'row' }}>
              <Button testID="change-password" title="Change password" kind="secondary" busy={saving} onPress={() => void changePassword()} />
            </View>
          </View>
        ) : null}

        {message ? (
          <T testID="account-message" size={13} style={{ paddingBottom: 12, color: message.error ? c.danger : c.muted }}>
            {message.text}
          </T>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, flexWrap: 'wrap' },
  controls: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  input: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
});
