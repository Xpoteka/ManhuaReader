/**
 * Admin-only parts of Settings: the connection to ManhuaScraper (address, API key, import of what
 * ManhuaScraper 2.x kept) and the accounts. Everything is kept on the ManhuaReader server.
 */
import { Download, KeyRound, Link2, Plug, Server, Trash2, UserPlus } from 'lucide-react-native';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import type { Role, ServerSettings, UserRow } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

const MIN_PASSWORD = 8;

type Note = { text: string; error: boolean } | null;

function Block({ title, description, testID, children }: { title: string; description?: string; testID?: string; children: ReactNode }) {
  return (
    <View className="gap-2" testID={testID}>
      <View className="gap-0.5 px-1">
        <Text className="text-base font-semibold">{title}</Text>
        {description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
      </View>
      <Card className="gap-0 py-0">{children}</Card>
    </View>
  );
}

function NoteText({ note, testID }: { note: Note; testID: string }) {
  if (!note) return null;
  return (
    <Text testID={testID} className={cn('text-sm', note.error ? 'text-destructive' : 'text-muted-foreground')}>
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
  const c = useColors();
  const [s, setS] = useState<ServerSettings | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);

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
      return `Saved. Connected to ManhuaScraper ${t.version}: ${t.series} series.`;
    });
  const test = () =>
    run('test', async () => {
      const t = await client!.testScraper();
      return `Connected to ManhuaScraper ${t.version}: ${t.series} series.`;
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
    <Block
      title="ManhuaScraper"
      testID="scraper-settings"
      description="Where the library comes from. ManhuaReader reads series and pages from ManhuaScraper with its API key; accounts and reading progress stay here.">
      <View className="gap-2.5 border-b border-border/70 px-5 py-4">
        <Input
          testID="scraper-url"
          icon={Link2}
          value={url}
          onChangeText={setUrl}
          placeholder="http://10.10.10.47:8787"
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="url"
        />
        <Input
          testID="scraper-key"
          icon={KeyRound}
          value={key}
          onChangeText={setKey}
          placeholder={s?.scraper_api_key_set ? `API key set (${s.scraper_api_key_hint}). Paste a new one to change it.` : 'API key: ManhuaScraper › Settings › Security'}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View className="flex-row flex-wrap gap-2">
          <Button testID="scraper-save" title="Save" icon={Server} variant="secondary" size="sm" busy={busy === 'save'} onPress={() => void save()} />
          <Button testID="scraper-test" title="Test" icon={Plug} variant="outline" size="sm" busy={busy === 'test'} onPress={() => void test()} />
        </View>
        <NoteText note={note} testID="scraper-message" />
      </View>
      <View className="flex-row flex-wrap items-center gap-3 border-b border-border/70 px-5 py-3.5">
        <View className="min-w-[160px] flex-1 gap-0.5">
          <Text className="text-[15px] font-medium">Show 18+ series by default</Text>
          <Text className="text-xs text-muted-foreground">For accounts allowed 18+ that did not choose themselves.</Text>
        </View>
        <Switch
          testID="adult-default"
          value={!!s?.show_adult_default}
          onValueChange={(v) => void setDefault(v)}
          trackColor={{ true: c.accent, false: c.cardAlt }}
          thumbColor="#fff"
        />
      </View>
      <View className="flex-row flex-wrap items-center gap-3 px-5 py-3.5">
        <View className="min-w-[160px] flex-1 gap-0.5">
          <Text className="text-[15px] font-medium">Import from ManhuaScraper 2.x</Text>
          <Text className="text-xs text-muted-foreground">
            {s?.last_import ? `Last: ${importText(s.last_import)}` : 'Accounts, reading progress and libraries kept by ManhuaScraper 2.1 to 2.4. Safe to repeat.'}
          </Text>
        </View>
        <Button testID="scraper-import" title="Import" icon={Download} variant="outline" size="sm" busy={busy === 'import'} onPress={() => void importNow()} />
      </View>
    </Block>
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
  const c = useColors();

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
    if (!name.trim()) return setNote({ text: 'Choose a user name', error: true });
    if (password.length < MIN_PASSWORD) return setNote({ text: `The password needs at least ${MIN_PASSWORD} characters`, error: true });
    setAdding(true);
    await act(async () => {
      await client!.addUser({ username: name.trim(), password, role, allow_adult: adult });
      setName('');
      setPassword('');
      setAdult(false);
      setRole('reader');
    }, `${name.trim()} can now sign in. Pass on the password; they can change it in Settings.`);
    setAdding(false);
  }

  return (
    <Block title="Users" testID="users-settings" description="Everyone who signs in to this ManhuaReader. Each has their own progress and library. Admins also manage users and the ManhuaScraper connection.">
      {(users ?? []).map((u) => (
        <UserItem key={u.id} u={u} onAct={act} />
      ))}
      <View className="gap-2.5 px-5 py-4">
        <Text className="text-[15px] font-medium">Add a user</Text>
        <Input testID="new-user-name" value={name} onChangeText={setName} placeholder="User name" autoCapitalize="none" autoCorrect={false} />
        <Input
          testID="new-user-password"
          value={password}
          onChangeText={setPassword}
          placeholder={`Password (at least ${MIN_PASSWORD} characters)`}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
        />
        <View className="flex-row flex-wrap items-center gap-3">
          <Segmented
            value={role}
            onChange={setRole}
            options={[
              { value: 'reader', label: 'Reader', testID: 'new-user-reader' },
              { value: 'admin', label: 'Admin', testID: 'new-user-admin' },
            ]}
          />
          <View className="flex-row items-center gap-2">
            <Switch testID="new-user-adult" value={adult || role === 'admin'} disabled={role === 'admin'} onValueChange={setAdult} trackColor={{ true: c.accent, false: c.cardAlt }} thumbColor="#fff" />
            <Text className="text-sm">May see 18+</Text>
          </View>
        </View>
        <View className="flex-row">
          <Button testID="add-user" title="Add user" icon={UserPlus} variant="secondary" size="sm" busy={adding} onPress={() => void add()} />
        </View>
        <NoteText note={note} testID="users-message" />
      </View>
    </Block>
  );
}

function UserItem({ u, onAct }: { u: UserRow; onAct: (fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const { client } = useSession();
  const c = useColors();
  const [newPassword, setNewPassword] = useState('');
  const [open, setOpen] = useState(false);

  return (
    <View testID={`user-${u.username}`} className="gap-2.5 border-b border-border/70 px-5 py-3.5">
      <View className="flex-row flex-wrap items-center gap-3">
        <View className="min-w-[150px] flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-[15px] font-medium">{u.username}</Text>
            <Badge variant={u.admin ? 'default' : 'secondary'} label={u.admin ? 'Admin' : 'Reader'} />
            {u.you ? <Text className="text-xs text-muted-foreground">(you)</Text> : null}
          </View>
          <Text className="text-xs text-muted-foreground">
            {u.chapters_read} chapter(s) read · {u.devices} device(s) signed in{u.imported ? ' · from ManhuaScraper' : ''}
          </Text>
        </View>
        <Button testID={`edit-${u.username}`} title={open ? 'Done' : 'Edit'} variant="outline" size="sm" onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        <View className="gap-2.5">
          <View className="flex-row flex-wrap items-center gap-3">
            <Segmented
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
                value={u.allow_adult}
                disabled={u.admin}
                onValueChange={(v) => void onAct(() => client!.updateUser(u.id, { allow_adult: v }))}
                trackColor={{ true: c.accent, false: c.cardAlt }}
                thumbColor="#fff"
              />
              <Text className="text-sm">May see 18+</Text>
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
                  if (newPassword.length < MIN_PASSWORD) throw new Error(`The password needs at least ${MIN_PASSWORD} characters`);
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
                title="Remove"
                icon={Trash2}
                variant="destructive"
                size="sm"
                onPress={async () => {
                  if (!(await confirm(`Remove ${u.username}?`, 'They can no longer sign in, and their reading progress and library are deleted.', 'Remove'))) return;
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
