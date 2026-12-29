/**
 * Settings, Lists: the reader's own AniList and MyAnimeList accounts, as many of each as they like (1.19.0),
 * each with its own choices: say one account for everything but 18+, another for 18+ only. Linking goes
 * through the site's own sign-in page (ManhuaReader never sees that password); after that the server syncs
 * every 15 minutes, and right away after reading, rating or adding to the library.
 */
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, View } from 'react-native';

import { SettingRow, SettingsCard } from '@/domains/settings/components/SettingsCard';
import { SheetFrame, SheetScroll, useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Loader } from '@/shared/ui/atoms/loader';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import type { ListContent, ListEntry, ListLink, ListService, ListStatus } from '../model/types';
import { LIST_CONTENTS, LIST_STATUSES, accountName, contentOf, linkLine, listRef, scoreText, statusLabel, summaryText } from '../model/lists';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

type Note = { text: string; error: boolean } | null;

const siteName = (s: string) => (s === 'mal' ? 'MyAnimeList' : 'AniList');
/** The same account, whether the server knows ids (1.19.0) or not. */
const same = (a: ListLink, b: ListLink) => (a.id != null && b.id != null ? a.id === b.id : a.service === b.service);

/** `always`: on its own page, say so when there is nothing to link, instead of showing nothing. */
export function ListsSettings({ always }: { always?: boolean } = {}) {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const params = useLocalSearchParams<{ list?: string; linked?: string; account?: string; again?: string }>();
  const [links, setLinks] = useState<ListLink[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [missing, setMissing] = useState<{
    name: string;
    entries: ListEntry[] | null;
  } | null>(null);
  const [ask, dialog] = useConfirm();
  // The site the reader went to allow ManhuaReader on, while they paste what it gave them.
  const [pasting, setPasting] = useState<{ service: ListService; input: string; content?: ListContent } | null>(null);
  // Linking another account of a site: what it will sync, picked before going to the site.
  const [adding, setAdding] = useState<{ service: ListService; content: ListContent } | null>(null);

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
    ? params.linked !== '1'
      ? { text: t('{siteName} isn\'t linked. Try again.', { siteName: siteName(backFrom) }), error: true }
      : params.again === '1'
        ? { text: againText(siteName(backFrom), params.account), error: true }
        : {
            text: params.account
              ? t('{site} is linked as {account}. Your list is coming over now.', { site: siteName(backFrom), account: params.account })
              : t('{site} is linked. Your list is coming over now.', { site: siteName(backFrom) }),
            error: false,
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
        title={t('Lists')}
        testID="lists-settings"
        description={t('Sync your AniList or MyAnimeList: saved series, chapters read and ratings. An admin sets this up first in Settings, Admin, List sites.')}>
        <View />
      </SettingsCard>
    );
  }

  const replace = (l: ListLink) => setLinks((cur) => (cur ?? []).map((x) => (same(x, l) ? l : x)));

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

  /** Sends the reader to the site to allow ManhuaReader. `content`: what a new account syncs. */
  const link = (s: ListService, content?: ListContent) => {
    const web = Platform.OS === 'web';
    const paste = !!links.find((x) => x.service === s)?.paste;
    // A tab opened right away, before the server answers, so the browser doesn't block it; this page keeps the paste box.
    const tab = web && paste ? window.open('about:blank', '_blank') : null;
    return run(`link-${s}`, async () => {
      let start;
      try {
        start = await client!.linkList(s, web, content);
      } catch (e) {
        tab?.close();
        throw e;
      }
      const name = start.paste ? siteName(s) : null;
      if (start.paste) setPasting({ service: s, input: '', content });
      setAdding(null);
      if (web && !start.paste) {
        window.location.assign(start.url);
        return null;
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = start.url;
      } else await Linking.openURL(start.url);
      return start.paste
        ? t('Allow ManhuaReader on {name}, then copy the address of the page you land on, or the code it shows, and paste it below.', { name })
        : t('Allow ManhuaReader on the page that opened, then come back here.');
    });
  };

  const finish = (s: ListService, input: string, content?: ListContent) =>
    run(`finish-${s}`, async () => {
      const l = await client!.finishList(s, input, content);
      setPasting(null);
      load();
      setTimeout(load, 2500); // the first sync runs in the background
      if (l.again) throw new Error(againText(l.name, l.account));
      return t('{name} is linked as {account}. Your list is coming over now.', { name: l.name, account: l.account });
    });

  const sync = (l: ListLink, label: string) =>
    run(`sync-${listRef(l)}`, async () => {
      const r = await client!.syncList(listRef(l));
      replace(r);
      return `${label}: ${summaryText(r.summary, l.name)}`;
    });

  async function unlink(l: ListLink, label: string) {
    const ok = await ask({
      title: t('Unlink {label}?', { label }),
      text: t('Nothing changes on {name} or in your library here; they just stop syncing.', { name: l.name }),
      ok: t('Unlink'),
      destructive: true,
    });
    if (ok) await run(`unlink-${listRef(l)}`, async () => (await client!.unlinkList(listRef(l)), load(), null));
  }

  const change = (l: ListLink, body: Parameters<NonNullable<typeof client>['updateList']>[1]) =>
    run(`set-${listRef(l)}`, async () => (replace(await client!.updateList(listRef(l), body)), null));

  function toggleStatus(l: ListLink, s: ListStatus) {
    const next = l.import_statuses.includes(s) ? l.import_statuses.filter((x) => x !== s) : [...l.import_statuses, s];
    replace({ ...l, import_statuses: next });
    void change(l, { import_statuses: next });
  }

  function setContent(l: ListLink, c: ListContent) {
    replace({ ...l, content: l.content ? c : undefined, sync_adult: c !== 'safe' });
    // A server before 1.19.0 only has the 18+ switch.
    void change(l, l.content ? { content: c } : { sync_adult: c !== 'safe' });
  }

  async function showMissing(l: ListLink, label: string) {
    setMissing({ name: label, entries: null });
    try {
      const entries = await client!.listEntries(listRef(l), 'unmatched');
      setMissing({ name: label, entries });
    } catch (e) {
      setMissing(null);
      setNote({ text: handleError(e), error: true });
    }
  }

  // One block per site: its accounts (or the Link button), then linking another one.
  const sites = [...new Set(links.map((l) => l.service))].map((service) => ({ service, rows: links.filter((l) => l.service === service) }));

  return (
    <SettingsCard
      title={t('Lists')}
      testID="lists-settings"
      description={t('Link your own AniList or MyAnimeList, more than one account each if you like. Series saved there come into your library, and chapters read and ratings go both ways, every 15 minutes and right after you read.')}>
      {sites.map(({ service, rows }, si) => {
        const linked = rows.filter((l) => l.linked);
        const site = rows[0];
        const several = linked.length > 1;
        const pasteHere = pasting?.service === service;
        const addingHere = adding?.service === service;
        return (
          <View key={service} testID={`list-${service}`} className={cn('gap-1 py-3', si < sites.length - 1 && 'border-b-hairline border-border')}>
            {!linked.length ? (
              <View className="flex-row items-center gap-3">
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text variant="ui-strong">{site.name}</Text>
                  <Text variant="caption" className="text-muted-foreground" testID={`list-${service}-status`}>
                    {linkLine(site)}
                  </Text>
                </View>
                <Button
                  testID={`list-${service}-link`}
                  title={t('Link')}
                  icon="link"
                  variant="outline"
                  size="sm"
                  disabled={!site.available}
                  busy={busy === `link-${service}`}
                  onPress={() => void link(service)}
                />
              </View>
            ) : null}
            {linked.map((l, i) => {
              // The first account keeps the site's own test ids (list-anilist-sync ...), as before several accounts.
              const p = i === 0 ? `list-${service}` : `list-${service}-${i + 1}`;
              const label = accountName(l, several);
              const content = contentOf(l);
              const choices = l.content ? LIST_CONTENTS : LIST_CONTENTS.filter((c) => c.value !== 'adult');
              return (
                <View key={listRef(l)} testID={`${p}-account`} className={cn('gap-1', i > 0 && 'mt-2 border-t-hairline border-border pt-3')}>
                  <View className="flex-row items-center gap-3">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row flex-wrap items-center gap-x-2">
                        <Text variant="ui-strong">{l.name}</Text>
                        {content !== 'all' ? (
                          <Text variant="caption-strong" className="text-seal" testID={`${p}-content-tag`}>
                            {content === 'adult' ? t('Only 18+') : t('No 18+')}
                          </Text>
                        ) : null}
                      </View>
                      <Text variant="caption" className="text-muted-foreground" testID={`${p}-status`}>
                        {linkLine(l)}
                      </Text>
                    </View>
                    <Button
                      testID={`${p}-sync`}
                      title={t('Sync now')}
                      icon="refresh"
                      variant="outline"
                      size="sm"
                      busy={busy === `sync-${listRef(l)}`}
                      onPress={() => void sync(l, label)}
                    />
                    <Button testID={`${p}-unlink`} title={t('Unlink')} variant="ghost" size="sm" onPress={() => void unlink(l, label)} />
                  </View>
                  {l.last_error ? (
                    <View className="flex-row flex-wrap items-center gap-2">
                      <Text variant="ui" className="text-destructive">
                        {l.last_error}
                      </Text>
                      {/ended/.test(l.last_error) ? <Button title={t('Link again')} variant="link" size="sm" onPress={() => void link(service)} /> : null}
                    </View>
                  ) : null}
                  {l.last_summary ? (
                    <Text variant="caption" className="text-muted-foreground">{t('Last sync: {summary}', { summary: summaryText(l.last_summary, l.name) })} {tn('{n} on your list.', l.entries)}</Text>
                  ) : null}
                  {l.unmatched ? (
                    <View className="flex-row flex-wrap items-center gap-x-2">
                      <Text variant="caption" className="text-muted-foreground">
                        {tn("{n} aren't on this server yet.", l.unmatched)}
                      </Text>
                      <Button testID={`${p}-missing`} title={t('Show')} variant="link" size="sm" onPress={() => void showMissing(l, label)} />
                    </View>
                  ) : null}
                  <SettingRow title={t('Bring into my library')} description={t('Series with these statuses there come into your library once.')} below>
                    {LIST_STATUSES.map((s) => {
                      const on = l.import_statuses.includes(s.value);
                      return (
                        <Button
                          key={s.value}
                          testID={`${p}-import-${s.value}`}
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
                  {l.sync_adult !== undefined ? (
                    <SettingRow title={t('18+ series')} description={LIST_CONTENTS.find((c) => c.value === content)!.text} below>
                      <Segmented
                        size="sm"
                        label={t('What syncs with this account')}
                        value={content}
                        options={choices.map((c) => ({ value: c.value, label: c.label, testID: `${p}-content-${c.value}` }))}
                        onChange={(c) => c !== content && setContent(l, c)}
                      />
                    </SettingRow>
                  ) : null}
                  <SettingRow title={t('Chapters read')} description={t('Whichever side is further wins. Nothing is ever marked unread.')}>
                    <Switch
                      testID={`${p}-progress`}
                      label={t('Sync chapters read')}
                      value={l.sync_progress}
                      onValueChange={(v) => void change(l, { sync_progress: v })}
                    />
                  </SettingRow>
                  <SettingRow title={t('Ratings')} description={t('Your rating of a series, on its page here.')}>
                    <Switch testID={`${p}-ratings`} label={t('Sync ratings')} value={l.sync_ratings} onValueChange={(v) => void change(l, { sync_ratings: v })} />
                  </SettingRow>
                  <SettingRow
                    title={t('Keep my library on {label}', { label })}
                    description={t('Series you add here, or start reading, go on the list too. Taken out here, they come off the list, or are marked Dropped if you read some. Completed ones stay.')}
                    last>
                    <Switch
                      testID={`${p}-add`}
                      label={t('Keep my library on {label}', { label })}
                      value={l.add_to_list}
                      onValueChange={(v) => void change(l, { add_to_list: v })}
                    />
                  </SettingRow>
                </View>
              );
            })}
            {/* Another account of this site (servers from 1.19.0 on: they give each account an id). */}
            {linked.length && linked[0].id != null && site.available && !addingHere && !pasteHere ? (
              <View className="flex-row pt-1">
                <Button
                  testID={`list-${service}-another`}
                  title={t('Link another {name} account', { name: site.name })}
                  icon="plus"
                  variant="outline"
                  size="sm"
                  onPress={() => setAdding({ service, content: linked.some((l) => contentOf(l) !== 'adult') ? 'adult' : 'safe' })}
                />
              </View>
            ) : null}
            {addingHere ? (
              <View className="gap-2 rounded-md border-hairline border-border p-3" testID={`list-${service}-adding`}>
                <Text variant="ui-strong">{t('Another {name} account', { name: site.name })}</Text>
                <Text variant="caption" className="text-muted-foreground">{t('{name} signs you in as whoever is signed in there now. Sign out on {name} first (or use a private window), then sign in as the other account.', { name: site.name })}</Text>
                <Text variant="caption-strong" className="pt-1 text-muted-foreground">{t('What syncs with it')}</Text>
                <Segmented
                  size="sm"
                  label={t('What syncs with the new account')}
                  value={adding.content}
                  options={LIST_CONTENTS.map((c) => ({ value: c.value, label: c.label, testID: `list-${service}-new-${c.value}` }))}
                  onChange={(c) => setAdding({ service, content: c })}
                />
                <Text variant="caption" className="text-muted-foreground">
                  {LIST_CONTENTS.find((c) => c.value === adding.content)!.text}
                </Text>
                <View className="flex-row flex-wrap gap-2 pt-1">
                  <Button
                    testID={`list-${service}-link-another`}
                    title={t('Continue to {name}', { name: site.name })}
                    icon="link"
                    size="sm"
                    busy={busy === `link-${service}`}
                    onPress={() => void link(service, adding.content)}
                  />
                  {site.paste ? (
                    <Button
                      title={t('I already have the address or code')}
                      variant="link"
                      size="sm"
                      onPress={() => {
                        setPasting({ service, input: '', content: adding.content });
                        setAdding(null);
                      }}
                    />
                  ) : null}
                  <Button title={t('Cancel')} variant="ghost" size="sm" onPress={() => setAdding(null)} />
                </View>
              </View>
            ) : null}
            {pasteHere ? (
              <View className="gap-2 pt-1" testID={`list-${service}-paste`}>
                <Text variant="caption" className="text-muted-foreground">{t('After allowing ManhuaReader on {name}, copy the address of the page you land on (even if it does not open), or the code {name} shows.', { name: site.name })}</Text>
                <Input
                  testID={`list-${service}-paste-input`}
                  icon="link"
                  value={pasting.input}
                  onChangeText={(v) => setPasting({ ...pasting, input: v })}
                  placeholder={service === 'anilist' ? t('Address, code or token') : t('Address or code')}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    testID={`list-${service}-finish`}
                    title={t('Finish linking')}
                    size="sm"
                    disabled={!pasting.input.trim()}
                    busy={busy === `finish-${service}`}
                    onPress={() => void finish(service, pasting.input, pasting.content)}
                  />
                  <Button title={t('Cancel')} variant="ghost" size="sm" onPress={() => setPasting(null)} />
                </View>
              </View>
            ) : null}
            {!linked.length && site.paste && !pasteHere && site.available ? (
              <View className="flex-row">
                <Button
                  testID={`list-${service}-have-code`}
                  title={t('I already have the address or code')}
                  variant="link"
                  size="sm"
                  onPress={() => setPasting({ service, input: '' })}
                />
              </View>
            ) : null}
          </View>
        );
      })}
      {(note ?? backNote) ? (
        <Text testID="lists-message" variant="ui" className={cn('pt-2', (note ?? backNote)!.error ? 'text-destructive' : 'text-muted-foreground')}>
          {(note ?? backNote)!.text}
        </Text>
      ) : null}
      <SheetFrame visible={!!missing} onClose={() => setMissing(null)} testID="lists-missing">
        <Text variant="caption-strong" className="px-3 py-2 text-muted-foreground">{t('On your {name} list, not on this server', { name: missing?.name })}</Text>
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
                    {[statusLabel(e.status), e.progress ? t('chapter {progress}', { progress: e.progress }) : null, scoreText(e.score) ? t('{score} out of 10', { score: scoreText(e.score) }) : null]
                      .filter(Boolean)
                      .join(', ')}
                  </Text>
                </View>
                <Icon name="external" size={16} className="text-muted-foreground" />
              </Pressable>
            ))}
          </SheetScroll>
        )}
        <Text variant="caption" className="px-3 pt-2 text-muted-foreground">{t('They come into your library by themselves once ManhuaScraper has them. An admin can add them there.')}</Text>
      </SheetFrame>
      {dialog}
    </SettingsCard>
  );
}

/** Signed in as an account that was linked already: how to link another one instead. */
function againText(name: string, account?: string | null): string {
  return account
    ? t('{account} was linked already. To link another {name} account, sign out on {name} first (or use a private window), then try again.', { account, name })
    : t('That account was linked already. To link another {name} account, sign out on {name} first (or use a private window), then try again.', { name });
}
