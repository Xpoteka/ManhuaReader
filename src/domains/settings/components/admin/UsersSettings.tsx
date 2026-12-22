import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { SettingRow, SettingsCard } from '../SettingsCard';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { Role, UserRow } from '@/domains/account/model/types';
import { useSession } from '@/shared/session/session';
import { t, tn } from '@/shared/i18n/i18n';
import { NoteText, type Note } from './NoteText';

const MIN_PASSWORD = 8;

export function UsersSettings() {
  const { client, handleError } = useSession();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('reader');
  const [adult, setAdult] = useState(false);
  // null: not chosen here, so the new account follows the server's default
  const [download, setDownload] = useState<boolean | null>(null);
  const [downloadDefault, setDownloadDefault] = useState<boolean | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    client
      ?.users()
      .then(setUsers)
      .catch((e) => setNote({ text: handleError(e), error: true }));
    client
      ?.settings()
      .then((s) => setDownloadDefault(s.can_download_default ?? null))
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
      await client!.addUser({ username: name.trim(), password, role, allow_adult: adult, ...(download === null ? {} : { can_download: download }) });
      setName('');
      setPassword('');
      setAdult(false);
      setDownload(null);
      setRole('reader');
    }, t('{name} can now sign in. Pass on the password, they can change it in Settings.', { name: name.trim() }));
    setAdding(false);
  }

  return (
    <SettingsCard title={t('Users')} testID="users-settings" description={t('Everyone who signs in to this ManhuaReader. Each has their own progress and library.')}>
      {downloadDefault !== null ? (
        <SettingRow
          title={t('Readers download without asking')}
          description={t('What they ask for is added at once, without your yes. For everyone you did not set differently below.')}>
          <Switch
            testID="download-default"
            label={t('Readers download without asking')}
            value={downloadDefault}
            onValueChange={(v) => void act(() => client!.updateSettings({ can_download_default: v }))}
          />
        </SettingRow>
      ) : null}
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
          {downloadDefault !== null ? (
            <View className="flex-row items-center gap-2">
              <Switch
                testID="new-user-download"
                label={t('Downloads without asking')}
                value={role === 'admin' || (download ?? downloadDefault)}
                disabled={role === 'admin'}
                onValueChange={setDownload}
              />
              <Text variant="ui">{t('Downloads without asking')}</Text>
            </View>
          ) : null}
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
            {u.can_download !== undefined ? (
              <View className="flex-row items-center gap-2">
                <Switch
                  testID={`download-${u.username}`}
                  label={t('Downloads without asking')}
                  value={u.can_download}
                  disabled={u.admin}
                  onValueChange={(v) => void onAct(() => client!.updateUser(u.id, { can_download: v }))}
                />
                <Text variant="ui">{t('Downloads without asking')}</Text>
              </View>
            ) : null}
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
