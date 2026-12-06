/**
 * Admin-only parts of Settings: the connection to ManhuaScraper (address, API key, import of what
 * ManhuaScraper 2.x kept) and the accounts. Everything is kept on the ManhuaReader server.
 */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { SettingRow, SettingsCard } from '@/components/SettingsCard';
import { useConfirm } from '@/components/Sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import type { Role, ServerSettings, UserRow } from '@/lib/api';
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
      <ScraperSettings />
      <UsersSettings />
    </>
  );
}

function ScraperSettings() {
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
      const t = await client!.testScraper();
      setConnected(`ManhuaScraper ${t.version}, ${t.series} series`);
      return 'Saved.';
    });
  const test = () =>
    run('test', async () => {
      const t = await client!.testScraper();
      setConnected(`ManhuaScraper ${t.version}, ${t.series} series`);
      return `Connected to ManhuaScraper ${t.version}, ${t.series} series.`;
    });
  const importNow = () =>
    run('import', async () => {
      const r = await client!.importFromScraper();
      setS((x) => (x ? { ...x, last_import: r } : x));
      return importText(r);
    });

  async function setDefault(v: boolean) {
    try {
      setS(await client!.updateSettings({ show_adult_default: v }));
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  }

  return (
    <SettingsCard
      title="ManhuaScraper"
      testID="scraper-settings"
      description="Where the library comes from. ManhuaReader reads series and pages from ManhuaScraper with its API key. Accounts and reading progress stay here.">
      <View className="gap-2.5 border-b-hairline border-border pb-4">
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
      <SettingRow title="Show 18+ series by default" description="For accounts allowed 18+ that did not choose themselves.">
        <Switch testID="adult-default" label="Show 18+ series by default" value={!!s?.show_adult_default} onValueChange={(v) => void setDefault(v)} />
      </SettingRow>
      <SettingRow
        title="Import from ManhuaScraper 2.x"
        last
        description={s?.last_import ? `Last: ${importText(s.last_import)}` : 'Accounts, reading progress and libraries kept by ManhuaScraper 2.1 to 2.4. Safe to repeat.'}>
        <Button testID="scraper-import" title="Import" icon="download" variant="outline" size="sm" busy={busy === 'import'} onPress={() => void importNow()} />
      </SettingRow>
    </SettingsCard>
  );
}

function importText(r: { users_added: string[]; users_matched: string[]; progress: number; shelf: number }): string {
  const added = r.users_added.length ? `${r.users_added.length} account(s) added (${r.users_added.join(', ')})` : 'no new accounts';
  return `${added}, ${r.progress} chapter(s) of progress, ${r.shelf} library entr${r.shelf === 1 ? 'y' : 'ies'}.`;
}

function UsersSettings() {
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
            {u.you ? (
              <Text variant="caption" className="text-muted-foreground">
                you
              </Text>
            ) : null}
          </View>
          <Text variant="caption" className="text-muted-foreground">
            {u.chapters_read} {u.chapters_read === 1 ? 'chapter' : 'chapters'} read, {u.devices} {u.devices === 1 ? 'device' : 'devices'} signed in
            {u.imported ? ', from ManhuaScraper' : ''}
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
            <Button title="Sign out their devices" variant="outline" size="sm" onPress={() => void onAct(() => client!.signOutUser(u.id), `${u.username} is signed out everywhere.`)} />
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
