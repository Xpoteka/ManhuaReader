/**
 * Settings, Lists: the reader's own AniList and MyAnimeList. Linking goes through the site's own sign-in
 * page (ManhuaReader never sees that password); after that the server syncs every hour, and right away
 * after reading, rating or adding to the library.
 */
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, View } from 'react-native';

import { SettingRow, SettingsCard } from '@/components/SettingsCard';
import { SheetFrame, SheetScroll, useConfirm } from '@/components/Sheet';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Loader } from '@/components/ui/loader';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import type { ListEntry, ListLink, ListService, ListStatus } from '@/lib/api';
import { LIST_STATUSES, linkLine, scoreText, statusLabel, summaryText } from '@/lib/lists';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

type Note = { text: string; error: boolean } | null;

/** `always`: on its own page, say so when there is nothing to link, instead of showing nothing. */
export function ListsSettings({ always }: { always?: boolean } = {}) {
  const { client, handleError } = useSession();
  const params = useLocalSearchParams<{ list?: string; linked?: string }>();
  const [links, setLinks] = useState<ListLink[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [missing, setMissing] = useState<{
    name: string;
    entries: ListEntry[] | null;
  } | null>(null);
  const [ask, dialog] = useConfirm();
  // The site the reader went to allow ManhuaReader on, while they paste what it gave them.
  const [pasting, setPasting] = useState<{ service: ListService; input: string } | null>(null);

  const load = useCallback(() => {
    client
      ?.lists()
      .then(setLinks)
      .catch(() => setLinks([])); // a server before 0.9.0: no lists
  }, [client]);
  useEffect(load, [load]);

  // Back from the site's sign-in page: in the browser the server sends us to /settings/lists?list=…; apps just come back.
  const backFrom = params.list === 'anilist' || params.list === 'mal' ? params.list : null;
  const backNote: Note = backFrom
    ? params.linked === '1'
      ? {
          text: `${backFrom === 'mal' ? 'MyAnimeList' : 'AniList'} is linked. Your list is coming over now.`,
          error: false,
        }
      : {
          text: `${backFrom === 'mal' ? 'MyAnimeList' : 'AniList'} isn't linked. Try again.`,
          error: true,
        }
    : null;
  useEffect(() => {
    if (!backFrom) return;
    const t = setTimeout(load, 2500); // the first sync runs in the background
    return () => clearTimeout(t);
  }, [backFrom, load]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && load());
    return () => sub.remove();
  }, [load]);

  if (!links || !links.length || !links.some((l) => l.available || l.linked)) {
    // Nothing to link yet: say so once, so readers know to ask.
    if (!links) return null;
    if (!links.length && !always) return null;
    return (
      <SettingsCard
        title="Lists"
        testID="lists-settings"
        description="Sync your AniList or MyAnimeList: saved series, chapters read and ratings. An admin sets this up first in Settings, Admin, List sites.">
        <View />
      </SettingsCard>
    );
  }

  const replace = (l: ListLink) => setLinks((cur) => (cur ?? []).map((x) => (x.service === l.service ? l : x)));

  async function run(what: string, fn: () => Promise<string | null>) {
    setBusy(what);
    setNote(null);
    try {
      const text = await fn();
      if (text) setNote({ text, error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
      load();
    } finally {
      setBusy(null);
    }
  }

  const link = (s: ListService) => {
    const web = Platform.OS === 'web';
    const paste = !!links.find((x) => x.service === s)?.paste;
    // A tab opened right away, before the server answers, so the browser doesn't block it; this page keeps the paste box.
    const tab = web && paste ? window.open('about:blank', '_blank') : null;
    return run(`link-${s}`, async () => {
      let start;
      try {
        start = await client!.linkList(s, web);
      } catch (e) {
        tab?.close();
        throw e;
      }
      const name = start.paste ? links.find((x) => x.service === s)?.name : null;
      if (start.paste) setPasting({ service: s, input: '' });
      if (web && !start.paste) {
        window.location.assign(start.url);
        return null;
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = start.url;
      } else await Linking.openURL(start.url);
      return start.paste
        ? `Allow ManhuaReader on ${name}, then copy the address of the page you land on, or the code it shows, and paste it below.`
        : 'Allow ManhuaReader on the page that opened, then come back here.';
    });
  };

  const finish = (s: ListService, input: string) =>
    run(`finish-${s}`, async () => {
      const l = await client!.finishList(s, input);
      replace(l);
      setPasting(null);
      setTimeout(load, 2500); // the first sync runs in the background
      return `${l.name} is linked as ${l.account}. Your list is coming over now.`;
    });

  const sync = (l: ListLink) =>
    run(`sync-${l.service}`, async () => {
      const r = await client!.syncList(l.service);
      replace(r);
      return `${l.name}: ${summaryText(r.summary, l.name)}`;
    });

  async function unlink(l: ListLink) {
    const ok = await ask({
      title: `Unlink ${l.name}?`,
      text: `Nothing changes on ${l.name} or in your library here; they just stop syncing.`,
      ok: 'Unlink',
      destructive: true,
    });
    if (ok) await run(`unlink-${l.service}`, async () => (replace(await client!.unlinkList(l.service)), null));
  }

  const change = (l: ListLink, body: Parameters<NonNullable<typeof client>['updateList']>[1]) =>
    run(`set-${l.service}`, async () => (replace(await client!.updateList(l.service, body)), null));

  function toggleStatus(l: ListLink, s: ListStatus) {
    const next = l.import_statuses.includes(s) ? l.import_statuses.filter((x) => x !== s) : [...l.import_statuses, s];
    replace({ ...l, import_statuses: next });
    void change(l, { import_statuses: next });
  }

  async function showMissing(l: ListLink) {
    setMissing({ name: l.name, entries: null });
    try {
      const entries = await client!.listEntries(l.service, 'unmatched');
      setMissing({ name: l.name, entries });
    } catch (e) {
      setMissing(null);
      setNote({ text: handleError(e), error: true });
    }
  }

  return (
    <SettingsCard
      title="Lists"
      testID="lists-settings"
      description="Link your own AniList or MyAnimeList. Series saved there come into your library, and chapters read and ratings go both ways, every hour and right after you read.">
      {links.map((l, i) => (
        <View key={l.service} testID={`list-${l.service}`} className={cn('gap-1 py-3', i < links.length - 1 && 'border-b-hairline border-border')}>
          <View className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text variant="ui-strong">{l.name}</Text>
              <Text variant="caption" className="text-muted-foreground" testID={`list-${l.service}-status`}>
                {linkLine(l)}
              </Text>
            </View>
            {l.linked ? (
              <>
                <Button
                  testID={`list-${l.service}-sync`}
                  title="Sync now"
                  icon="refresh"
                  variant="outline"
                  size="sm"
                  busy={busy === `sync-${l.service}`}
                  onPress={() => void sync(l)}
                />
                <Button testID={`list-${l.service}-unlink`} title="Unlink" variant="ghost" size="sm" onPress={() => void unlink(l)} />
              </>
            ) : (
              <Button
                testID={`list-${l.service}-link`}
                title="Link"
                icon="link"
                variant="outline"
                size="sm"
                disabled={!l.available}
                busy={busy === `link-${l.service}`}
                onPress={() => void link(l.service)}
              />
            )}
          </View>
          {pasting?.service === l.service && !l.linked ? (
            <View className="gap-2 pt-1" testID={`list-${l.service}-paste`}>
              <Text variant="caption" className="text-muted-foreground">
                After allowing ManhuaReader on {l.name}, copy the address of the page you land on (even if it does not open), or the code {l.name} shows.
              </Text>
              <Input
                testID={`list-${l.service}-paste-input`}
                icon="link"
                value={pasting.input}
                onChangeText={(v) => setPasting({ service: l.service, input: v })}
                placeholder={l.service === 'anilist' ? 'Address, code or token' : 'Address or code'}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View className="flex-row flex-wrap gap-2">
                <Button
                  testID={`list-${l.service}-finish`}
                  title="Finish linking"
                  size="sm"
                  disabled={!pasting.input.trim()}
                  busy={busy === `finish-${l.service}`}
                  onPress={() => void finish(l.service, pasting.input)}
                />
                <Button title="Cancel" variant="ghost" size="sm" onPress={() => setPasting(null)} />
              </View>
            </View>
          ) : null}
          {!l.linked && l.paste && pasting?.service !== l.service && l.available ? (
            <View className="flex-row">
              <Button
                testID={`list-${l.service}-have-code`}
                title="I already have the address or code"
                variant="link"
                size="sm"
                onPress={() => setPasting({ service: l.service, input: '' })}
              />
            </View>
          ) : null}
          {l.linked && l.last_error ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text variant="ui" className="text-destructive">
                {l.last_error}
              </Text>
              {/ended/.test(l.last_error) ? <Button title="Link again" variant="link" size="sm" onPress={() => void link(l.service)} /> : null}
            </View>
          ) : null}
          {l.linked ? (
            <>
              {l.last_summary ? (
                <Text variant="caption" className="text-muted-foreground">
                  Last sync: {summaryText(l.last_summary, l.name)} {l.entries} on your list.
                </Text>
              ) : null}
              {l.unmatched ? (
                <View className="flex-row flex-wrap items-center gap-x-2">
                  <Text variant="caption" className="text-muted-foreground">
                    {l.unmatched} {l.unmatched === 1 ? "isn't" : "aren't"} on this server yet.
                  </Text>
                  <Button testID={`list-${l.service}-missing`} title="Show" variant="link" size="sm" onPress={() => void showMissing(l)} />
                </View>
              ) : null}
              <SettingRow title="Bring into my library" description="Series with these statuses there come into your library once." below>
                {LIST_STATUSES.map((s) => {
                  const on = l.import_statuses.includes(s.value);
                  return (
                    <Button
                      key={s.value}
                      testID={`list-${l.service}-import-${s.value}`}
                      size="sm"
                      variant={on ? 'default' : 'outline'}
                      accessibilityState={{ selected: on }}
                      icon={on ? 'check' : undefined}
                      title={s.label}
                      onPress={() => toggleStatus(l, s.value)}
                    />
                  );
                })}
              </SettingRow>
              <SettingRow title="Chapters read" description="Whichever side is further wins. Nothing is ever marked unread.">
                <Switch
                  testID={`list-${l.service}-progress`}
                  label="Sync chapters read"
                  value={l.sync_progress}
                  onValueChange={(v) => void change(l, { sync_progress: v })}
                />
              </SettingRow>
              <SettingRow title="Ratings" description="Your rating of a series, on its page here.">
                <Switch
                  testID={`list-${l.service}-ratings`}
                  label="Sync ratings"
                  value={l.sync_ratings}
                  onValueChange={(v) => void change(l, { sync_ratings: v })}
                />
              </SettingRow>
              {l.sync_adult !== undefined ? (
                <SettingRow
                  title="18+ series"
                  description="Off: 18+ series stay out of the sync, both ways. They don't come into your library, and their progress and ratings stay where they are.">
                  <Switch
                    testID={`list-${l.service}-adult`}
                    label="Sync 18+ series"
                    value={l.sync_adult}
                    onValueChange={(v) => void change(l, { sync_adult: v })}
                  />
                </SettingRow>
              ) : null}
              <SettingRow
                title={`Keep my library on ${l.name}`}
                description="Series you add here, or start reading, go on the list too. Taken out here, they come off the list, or are marked Dropped if you read some. Completed ones stay."
                last>
                <Switch
                  testID={`list-${l.service}-add`}
                  label={`Keep my library on ${l.name}`}
                  value={l.add_to_list}
                  onValueChange={(v) => void change(l, { add_to_list: v })}
                />
              </SettingRow>
            </>
          ) : null}
        </View>
      ))}
      {(note ?? backNote) ? (
        <Text testID="lists-message" variant="ui" className={cn('pt-2', (note ?? backNote)!.error ? 'text-destructive' : 'text-muted-foreground')}>
          {(note ?? backNote)!.text}
        </Text>
      ) : null}
      <SheetFrame visible={!!missing} onClose={() => setMissing(null)} testID="lists-missing">
        <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">
          On your {missing?.name} list, not on this server
        </Text>
        {missing && !missing.entries ? (
          <View className="items-center py-6">
            <Loader />
          </View>
        ) : (
          <SheetScroll style={{ maxHeight: 380 }}>
            {(missing?.entries ?? []).map((e) => (
              <Pressable
                key={e.remote_id}
                role="link"
                onPress={() => void Linking.openURL(e.url)}
                className={cn('min-h-12 flex-row items-center gap-3 rounded-md px-3 py-2 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
                <View className="min-w-0 flex-1">
                  <Text variant="ui" numberOfLines={1}>
                    {e.title}
                  </Text>
                  <Text variant="caption" className="text-muted-foreground">
                    {[statusLabel(e.status), e.progress ? `chapter ${e.progress}` : null, scoreText(e.score) ? `${scoreText(e.score)} out of 10` : null]
                      .filter(Boolean)
                      .join(', ')}
                  </Text>
                </View>
                <Icon name="external" size={16} className="text-muted-foreground" />
              </Pressable>
            ))}
          </SheetScroll>
        )}
        <Text variant="caption" className="px-3 pt-2 text-muted-foreground">
          They come into your library by themselves once ManhuaScraper has them. An admin can add them there.
        </Text>
      </SheetFrame>
      {dialog}
    </SettingsCard>
  );
}
