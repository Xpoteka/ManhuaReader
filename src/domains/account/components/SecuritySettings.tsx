/**
 * Security in Settings (1.5.0). For everyone: two-step sign-in and the devices signed in to the
 * account. For admins: how the server may be used from the internet, the security log, and the 18+
 * check (series that show to accounts without 18+ but might be 18+).
 */
import qrcodeGenerator from 'qrcode-generator';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { SettingRow, SettingsCard } from '@/domains/settings/components/SettingsCard';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { AdultCheck, DeviceSession, SecurityEvent, TwoFactorStart } from '../model/types';
import type { ServerSettings } from '@/domains/settings/model/types';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { locale, N_, t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

type Note = { text: string; error: boolean } | null;

function NoteText({ note, testID }: { note: Note; testID: string }) {
  if (!note) return null;
  return (
    <Text testID={testID} variant="ui" className={cn(note.error ? 'text-destructive' : 'text-muted-foreground')}>
      {note.text}
    </Text>
  );
}

const when = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
};

/** A QR code for authenticator apps, drawn as one SVG path (black on white, whatever the theme). */
export function QrCode({ value, size = 184, testID }: { value: string; size?: number; testID?: string }) {
  const { d, n } = useMemo(() => {
    const qr = qrcodeGenerator(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let path = '';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { d: path, n: count + 8 };
  }, [value]);
  return (
    <View testID={testID} accessibilityLabel={t('QR code for your authenticator app')} className="self-start rounded-md bg-white p-1">
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Rect x={0} y={0} width={n} height={n} fill="#ffffff" />
        <Path d={d} fill="#000000" />
      </Svg>
    </View>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <View testID="recovery-codes" className="gap-2 rounded-md border-hairline border-border bg-background p-3">
      <Text variant="ui-strong">{t('Recovery codes')}</Text>
      <Text variant="caption" className="text-muted-foreground">{t('Each works once, instead of a code, if you lose your phone. Keep them somewhere safe, like a password manager. They are only shown now.')}</Text>
      <View className="flex-row flex-wrap gap-x-5 gap-y-1">
        {codes.map((c) => (
          <Text key={c} variant="ui" className="font-mono" selectable>
            {c}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** Two-step sign-in: a code from an authenticator app after the password. */
export function TwoFactorSettings() {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const { me, setMe } = useMe();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [start, setStart] = useState<TwoFactorStart | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  /** Asking for the password (and a code) to turn it off, or for new recovery codes. */
  const [mode, setMode] = useState<'off' | 'renew' | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  if (!me || me.two_factor === undefined) return null; // a server before 1.5.0
  const on = !!me.two_factor;

  async function run(fn: () => Promise<void>) {
    if (!client) return;
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      // 400s are wrong passwords or codes: say so, don't sign out
      setNote({ text: e instanceof Error && 'status' in e && (e as { status: number }).status === 401 ? handleError(e) : (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  const begin = () =>
    run(async () => {
      if (!password) throw new Error(t('Enter your password.'));
      setStart(await client!.startTwoFactor(password));
      setPassword('');
      setCodes(null);
    });

  const confirm = () =>
    run(async () => {
      const res = await client!.confirmTwoFactor(code.trim());
      const { recovery_codes, ...next } = res;
      setMe(next);
      setCodes(recovery_codes);
      setStart(null);
      setCode('');
      setNote({ text: t('Two-step sign-in is on. Other devices stay signed in.'), error: false });
    });

  const turnOff = () =>
    run(async () => {
      if (!password || !code) throw new Error(t('Enter your password and a code.'));
      setMe(await client!.disableTwoFactor(password, code.trim()));
      setPassword('');
      setCode('');
      setMode(null);
      setCodes(null);
      setNote({ text: t('Two-step sign-in is off.'), error: false });
    });

  const renew = () =>
    run(async () => {
      if (!password) throw new Error(t('Enter your password.'));
      setCodes((await client!.newRecoveryCodes(password)).recovery_codes);
      setPassword('');
      setMode(null);
      setMe({ ...me, recovery_codes_left: 10 });
    });

  return (
    <SettingsCard
      testID="two-factor-settings"
      title={t('Two-step sign-in')}
      description={t('After your password, a 6-digit code from an authenticator app (Apple Passwords, Google Authenticator, 1Password...). Admins need it to use admin pages from outside the home network.')}>
      <SettingRow
        title={on ? t('On') : t('Off')}
        description={
          on
            ? tn('{n} recovery codes left.', me.recovery_codes_left ?? 0)
            : me.admin
              ? t('Recommended for admins once ManhuaReader is on the internet.')
              : t('Optional for readers.')
        }>
        <Badge variant={on ? 'solid' : 'outline'} label={on ? t('On') : t('Off')} />
      </SettingRow>

      {!on && !start ? (
        <View className="gap-2.5 pt-3">
          <Input
            testID="two-factor-password"
            icon="key"
            value={password}
            onChangeText={setPassword}
            placeholder={t('Your password')}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
            onSubmitEditing={() => void begin()}
          />
          <View className="flex-row">
            <Button testID="two-factor-start" title={t('Turn on')} variant="secondary" size="sm" busy={busy} onPress={() => void begin()} />
          </View>
        </View>
      ) : null}

      {start ? (
        <View className="gap-3 pt-3">
          <Text variant="ui">{Platform.OS !== 'web' ? t('1. Scan this with your authenticator app, or open it there.') : t('1. Scan this with your authenticator app.')}</Text>
          <QrCode value={start.otpauth_url} testID="two-factor-qr" />
          <View className="flex-row flex-wrap gap-2">
            {Platform.OS !== 'web' ? (
              <Button title={t('Open in authenticator app')} icon="external" variant="outline" size="sm" onPress={() => void Linking.openURL(start.otpauth_url)} />
            ) : null}
          </View>
          <Text variant="caption" className="text-muted-foreground">{t("Can't scan? Type this key into the app (time-based):")}</Text>
          <Text testID="two-factor-secret" variant="ui" className="font-mono" selectable>
            {start.secret.replace(/(.{4})/g, '$1 ').trim()}
          </Text>
          <Text variant="ui">{t('2. Enter the code the app shows.')}</Text>
          <Input
            testID="two-factor-confirm-code"
            value={code}
            onChangeText={setCode}
            placeholder="123456"
            inputMode="numeric"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            onSubmitEditing={() => void confirm()}
          />
          <View className="flex-row gap-2">
            <Button testID="two-factor-confirm" title={t('Turn on')} variant="secondary" size="sm" busy={busy} onPress={() => void confirm()} />
            <Button title={t('Cancel')} variant="ghost" size="sm" onPress={() => setStart(null)} />
          </View>
        </View>
      ) : null}

      {codes ? (
        <View className="pt-3">
          <RecoveryCodes codes={codes} />
        </View>
      ) : null}

      {on && !mode ? (
        <View className="flex-row flex-wrap gap-2 pt-3">
          <Button testID="two-factor-off" title={t('Turn off')} variant="outline" size="sm" onPress={() => setMode('off')} />
          <Button
            testID="two-factor-renew"
            title={t('New recovery codes')}
            variant="ghost"
            size="sm"
            onPress={() => {
              setMode('renew');
              setCodes(null);
            }}
          />
        </View>
      ) : null}

      {on && mode ? (
        <View className="gap-2.5 pt-3">
          <Input
            testID="two-factor-password"
            icon="key"
            value={password}
            onChangeText={setPassword}
            placeholder={t('Your password')}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
          />
          {mode === 'off' ? (
            <Input testID="two-factor-off-code" value={code} onChangeText={setCode} placeholder={t('Code from the app, or a recovery code')} autoCapitalize="none" />
          ) : null}
          <View className="flex-row gap-2">
            {mode === 'off' ? (
              <Button testID="two-factor-off-confirm" title={t('Turn off')} variant="destructive" size="sm" busy={busy} onPress={() => void turnOff()} />
            ) : (
              <Button testID="two-factor-renew-confirm" title={t('New recovery codes')} variant="secondary" size="sm" busy={busy} onPress={() => void renew()} />
            )}
            <Button
              title={t('Cancel')}
              variant="ghost"
              size="sm"
              onPress={() => {
                setMode(null);
                setNote(null);
              }}
            />
          </View>
        </View>
      ) : null}

      <View className="pt-3">
        <NoteText note={note} testID="two-factor-message" />
      </View>
    </SettingsCard>
  );
}

/** The devices signed in to this account; sign one out, or all the others. */
export function DevicesSettings() {
  const { client, signOut, handleError } = useSession();
  const [list, setList] = useState<DeviceSession[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [ask, dialog] = useConfirm();

  const load = useCallback(() => {
    client
      ?.sessions()
      .then(setList)
      .catch((e) => {
        // a server before 1.5.0 has no list
        if (e && (e as { status?: number }).status === 404) setList(null);
        else setNote({ text: handleError(e), error: true });
      });
  }, [client, handleError]);
  useEffect(load, [load]);

  if (!list) return note ? <NoteText note={note} testID="devices-message" /> : null;

  async function end(s: DeviceSession) {
    if (s.current) return signOut();
    if (!(await ask({ title: s.device ? t('Sign out {device}?', { device: s.device }) : t('Sign out this device?'), text: t('It has to sign in again with the password.'), ok: t('Sign out') }))) return;
    try {
      await client!.endSession(s.id);
      load();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  }

  async function endOthers() {
    if (!(await ask({ title: t('Sign out every other device?'), text: t('Only this one stays signed in.'), ok: t('Sign out') }))) return;
    try {
      await client!.endOtherSessions();
      setNote({ text: t('Every other device is signed out.'), error: false });
      load();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    }
  }

  return (
    <SettingsCard testID="devices-settings" title={t('Signed-in devices')} description={t('A device unused for 90 days is signed out by itself.')}>
      {dialog}
      {list.map((s, i) => (
        <SettingRow
          key={s.id}
          title={s.current ? t('{device} (this one)', { device: s.device ?? t('Unknown device') }) : (s.device ?? t('Unknown device'))}
          description={[t('Last used {when}', { when: when(s.last_used_at) }), s.ip ? t('from {ip}', { ip: s.ip }) : null, s.two_factor ? 'with two-step sign-in' : null].filter(Boolean).join(', ')}
          last={i === list.length - 1 && list.length < 2}>
          <Button testID={`end-session-${i}`} title={t('Sign out')} variant="outline" size="sm" onPress={() => void end(s)} />
        </SettingRow>
      ))}
      {list.length > 1 ? (
        <View className="flex-row pt-3">
          <Button testID="end-other-sessions" title={t('Sign out every other device')} variant="ghost" size="sm" onPress={() => void endOthers()} />
        </View>
      ) : null}
      <NoteText note={note} testID="devices-message" />
    </SettingsCard>
  );
}

// ------------------------------------------------------------------ admins

const EVENTS: Record<string, string> = {
  setup: N_('First account created'),
  login: N_('Signed in'),
  login_failed: N_('Wrong password or code'),
  password_check_failed: N_('Wrong current password'),
  password_changed: N_('Changed password'),
  username_changed: N_('Changed user name'),
  two_factor_on: N_('Turned on two-step sign-in'),
  two_factor_off: N_('Turned off two-step sign-in'),
  recovery_code_used: N_('Used a recovery code'),
  recovery_codes_renewed: N_('New recovery codes'),
  signed_out_device: N_('Signed a device out'),
  signed_out_others: N_('Signed other devices out'),
  user_created: N_('Added a user'),
  user_changed: N_('Changed a user'),
  user_signed_out: N_('Signed a user out'),
  user_removed: N_('Removed a user'),
  settings_changed: N_('Changed settings'),
  library_added: N_('Added a library folder'),
  library_removed: N_('Removed a library folder'),
  series_adult: N_('Changed 18+'),
  series_merged: N_('Merged two series'),
  series_unmerged: N_('Took a merged series apart'),
};

/** Public address, admin pages from the internet, and the security log. */
export function AdminSecuritySettings() {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const { me } = useMe();
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [publicUrl, setPublicUrl] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [log, setLog] = useState<SecurityEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    client
      ?.settings()
      .then((s) => {
        setSettings(s);
        setPublicUrl(s.public_url ?? '');
      })
      .catch((e) => setNote({ text: handleError(e), error: true }));
    client
      ?.securityLog()
      .then((l) => {
        setLog(l);
        setMore(l.length === 100);
      })
      .catch(() => setLog(null));
  }, [client, handleError]);

  async function save(body: Parameters<NonNullable<typeof client>['updateSettings']>[0], done: string) {
    setSaving(true);
    setNote(null);
    try {
      const s = await client!.updateSettings(body);
      setSettings(s);
      setPublicUrl(s.public_url ?? '');
      setNote({ text: done, error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setSaving(false);
    }
  }

  async function older() {
    if (!log?.length) return;
    const next = await client!.securityLog(log[log.length - 1].id).catch(() => []);
    setLog([...log, ...next]);
    setMore(next.length === 100);
  }

  return (
    <View className="gap-6">
      <SettingsCard
        testID="internet-settings"
        title={t('On the internet')}
        description={t('Put ManhuaReader behind a Cloudflare Tunnel or a reverse proxy with https. Never forward its port straight from the router.')}>
        <SettingRow
          title={t('Where you are now')}
          description={
            me?.home_network
              ? t('On the home network: admin pages always work here.')
              : me?.admin_here
                ? t('On the internet, signed in with two-step sign-in.')
                : t('On the internet.')
          }>
          <Badge variant={me?.home_network ? 'solid' : 'outline'} label={me?.home_network ? t('Home') : t('Internet')} />
        </SettingRow>
        <View className="gap-2.5 border-b-hairline border-border py-3">
          <Text variant="ui-strong">{t('Public address')}</Text>
          <Text variant="caption" className="text-muted-foreground">{t('The https address people open, like https://read.example.com. AniList and MyAnimeList send readers back to it.')}</Text>
          <Input
            testID="public-url"
            value={publicUrl}
            onChangeText={setPublicUrl}
            placeholder="https://read.example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            inputMode="url"
          />
          <View className="flex-row">
            <Button testID="save-public-url" title={t('Save')} variant="secondary" size="sm" busy={saving} onPress={() => void save({ public_url: publicUrl }, 'Saved.')} />
          </View>
        </View>
        <SettingRow
          title={t('Admin pages from the internet')}
          description={t('On the home network they always work. From anywhere else, an admin account needs two-step sign-in, or you can keep them home-only.')}
          below
          last>
          {settings ? (
            <Segmented
              label={t('Admin pages from the internet')}
              value={settings.admin_remote ?? 'two_factor'}
              onChange={(v) => void save({ admin_remote: v }, v === 'never' ? 'Admin pages now only work on the home network.' : 'Admin pages work from anywhere with two-step sign-in.')}
              options={[
                { value: 'two_factor', label: t('With two-step sign-in'), testID: 'admin-remote-two-factor' },
                { value: 'never', label: t('Home network only'), testID: 'admin-remote-never' },
              ]}
            />
          ) : null}
        </SettingRow>
        <NoteText note={note} testID="internet-message" />
      </SettingsCard>

      <SettingsCard testID="security-log" title={t('Security log')} description={t('Sign-ins, wrong passwords and admin changes, newest first. Kept for 180 days.')}>
        {(log ?? []).map((e, i) => (
          <View key={e.id} className={cn('gap-0.5 py-2.5', i < (log ?? []).length - 1 && 'border-b-hairline border-border')}>
            <View className="flex-row flex-wrap items-center gap-x-2">
              <Text variant="ui-strong" className={cn(e.event === 'login_failed' || e.event === 'password_check_failed' ? 'text-destructive' : undefined)}>
                {EVENTS[e.event] ? t(EVENTS[e.event]) : e.event}
              </Text>
              {e.username ? <Text variant="ui">{e.username}</Text> : null}
            </View>
            <Text variant="caption" className="text-muted-foreground">
              {[when(e.at), e.ip, e.detail].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ))}
        {log && !log.length ? <Text variant="muted">{t('Nothing yet.')}</Text> : null}
        {more ? (
          <View className="flex-row pt-2">
            <Button title={t('Older')} variant="ghost" size="sm" onPress={() => void older()} />
          </View>
        ) : null}
      </SettingsCard>
    </View>
  );
}

/** Series shown to accounts without 18+ that might be 18+: mark them, or say they aren't. */
export function AdultCheckSettings() {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [check, setCheck] = useState<AdultCheck | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    client
      ?.adultCheck()
      .then(setCheck)
      .catch((e) => (e && (e as { status?: number }).status === 404 ? setCheck(null) : setNote({ text: handleError(e), error: true })));
  }, [client, handleError]);
  useEffect(load, [load]);

  if (!check) return note ? <NoteText note={note} testID="adult-check-message" /> : null;

  async function mark(ids: number[], adult: boolean) {
    setBusy(true);
    setNote(null);
    try {
      const r = await client!.setAdultMany(ids, adult);
      setNote({ text: adult ? tn('{n} series marked 18+.', r.changed) : tn('{n} series marked not 18+.', r.changed), error: false });
      load();
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  const shown = check.series.slice(0, 200);
  return (
    <SettingsCard
      testID="adult-check"
      title={t('18+ check')}
      description={
        check.series.length
          ? t('{n} of {checked} series show to accounts without 18+ but might be 18+: not matched on any site, or with mature genres. Check them before you give out accounts.', { n: check.series.length, checked: check.checked })
          : t('All {checked} series checked: nothing looks 18+ without being marked.', { checked: check.checked })
      }>
      {shown.map((s, i) => (
        <SettingRow key={s.series_id} title={s.title} description={s.reasons.join('. ')} last={i === shown.length - 1}>
          <Button testID={`adult-yes-${s.series_id}`} title="18+" variant="outline" size="sm" disabled={busy} onPress={() => void mark([s.series_id], true)} />
          <Button testID={`adult-no-${s.series_id}`} title={t('Not 18+')} variant="ghost" size="sm" disabled={busy} onPress={() => void mark([s.series_id], false)} />
        </SettingRow>
      ))}
      {check.series.length > 1 ? (
        <View className="flex-row flex-wrap gap-2 pt-3">
          <Button
            testID="adult-all"
            title={t('Mark all {n} as 18+', { n: check.series.length })}
            variant="secondary"
            size="sm"
            busy={busy}
            onPress={() => void mark(
              check.series.map((s) => s.series_id),
              true,
            )}
          />
        </View>
      ) : null}
      <NoteText note={note} testID="adult-check-message" />
    </SettingsCard>
  );
}
