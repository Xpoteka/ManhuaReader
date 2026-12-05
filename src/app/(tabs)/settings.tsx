import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { ReactNode, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { Button, Chip, T } from '@/components/ui';
import { DEFAULT_PREFS, usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <T bold muted size={13} style={{ textTransform: 'uppercase', marginLeft: 4 }}>
        {title}
      </T>
      <View style={[styles.card, { backgroundColor: c.card }]}>{children}</View>
    </View>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 160 }}>
        <T>{label}</T>
        {hint ? <T muted size={13}>{hint}</T> : null}
      </View>
      <View style={styles.controls}>{children}</View>
    </View>
  );
}

export default function Settings() {
  const c = useColors();
  const { account, client, signOut } = useSession();
  const { prefs, update } = usePrefs();
  const [serverVersion, setServerVersion] = useState<string | null>(null);

  useEffect(() => {
    client?.me().then((m) => setServerVersion(m.version)).catch(() => setServerVersion(null));
  }, [client]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 20, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <Section title="Reading">
        <Row label="Reading mode" hint="Per series too, from the reader's menu">
          <Chip testID="pref-vertical" label="Vertical" active={prefs.mode === 'vertical'} onPress={() => update({ mode: 'vertical' })} />
          <Chip testID="pref-paged" label="Paged" active={prefs.mode === 'paged'} onPress={() => update({ mode: 'paged' })} />
        </Row>
        <Row label="Page direction" hint="Paged mode">
          <Chip label="Left to right" active={prefs.direction === 'ltr'} onPress={() => update({ direction: 'ltr' })} />
          <Chip label="Right to left" active={prefs.direction === 'rtl'} onPress={() => update({ direction: 'rtl' })} />
        </Row>
        <Row label="Space between pages" hint="Vertical mode">
          {[0, 8, 24].map((g) => (
            <Chip key={g} label={g === 0 ? 'None' : g === 8 ? 'Small' : 'Large'} active={prefs.gap === g} onPress={() => update({ gap: g })} />
          ))}
        </Row>
        <Row label="Page width on large screens" hint="Vertical mode">
          {[600, 800, 1100, 0].map((w) => (
            <Chip key={w} label={w === 0 ? 'Full' : `${w}`} active={prefs.maxWidth === w} onPress={() => update({ maxWidth: w })} />
          ))}
        </Row>
        <Row label="Tap the edges to turn pages">
          <Switch value={prefs.tapToTurn} onValueChange={(v) => update({ tapToTurn: v })} />
        </Row>
        {Platform.OS !== 'web' ? (
          <Row label="Keep the screen on while reading">
            <Switch value={prefs.keepAwake} onValueChange={(v) => update({ keepAwake: v })} />
          </Row>
        ) : null}
        <Row label="Reset per-series modes" hint={`${Object.keys(prefs.seriesMode).length} series have their own mode`}>
          <Button title="Reset" kind="ghost" onPress={() => update({ seriesMode: DEFAULT_PREFS.seriesMode })} />
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Theme">
          <Chip label="System" active={prefs.theme === 'system'} onPress={() => update({ theme: 'system' })} />
          <Chip label="Dark" active={prefs.theme === 'dark'} onPress={() => update({ theme: 'dark' })} />
          <Chip label="Light" active={prefs.theme === 'light'} onPress={() => update({ theme: 'light' })} />
        </Row>
      </Section>

      <Section title="Server">
        <Row label="ManhuaScraper" hint={account?.server}>
          <T muted>{serverVersion ? `v${serverVersion}` : ''}</T>
        </Row>
        <Row label="Signed in as" hint={account?.username ?? 'Logins are off on this server'}>
          <Button testID="sign-out" title="Sign out" kind="ghost" onPress={() => void signOut()} />
        </Row>
        {Platform.OS !== 'web' ? (
          <Row label="Image cache" hint="Pages and covers kept for faster loading (offline downloads stay)">
            <Button title="Clear" kind="ghost" onPress={() => void Image.clearDiskCache()} />
          </Row>
        ) : null}
      </Section>

      <T muted size={13} style={{ textAlign: 'center', color: c.muted }}>
        ManhuaReader {Constants.expoConfig?.version ?? ''}
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, flexWrap: 'wrap' },
  controls: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
});
