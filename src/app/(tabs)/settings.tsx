import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { BookOpenText, LogOut, Monitor, Moon, Rows3, Sun } from 'lucide-react-native';
import { ReactNode, useEffect, useState } from 'react';
import { Platform, ScrollView, Switch, View } from 'react-native';

import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { Text } from '@/components/ui/text';
import { DEFAULT_PREFS, usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="gap-0.5 px-1">
        <Text className="text-base font-semibold">{title}</Text>
        {description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
      </View>
      <Card className="gap-0 py-0">{children}</Card>
    </View>
  );
}

function Row({ label, hint, children, last }: { label: string; hint?: string; children: ReactNode; last?: boolean }) {
  return (
    <View className={cn('flex-row flex-wrap items-center gap-3 px-5 py-3.5', !last && 'border-b border-border/70')}>
      <View className="min-w-[160px] flex-1 gap-0.5">
        <Text className="text-[15px] font-medium">{label}</Text>
        {hint ? <Text className="text-xs text-muted-foreground">{hint}</Text> : null}
      </View>
      <View className="flex-row flex-wrap items-center gap-2">{children}</View>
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

  const toggle = (value: boolean, onValueChange: (v: boolean) => void) => (
    <Switch value={value} onValueChange={onValueChange} trackColor={{ true: c.accent, false: c.cardAlt }} thumbColor="#fff" />
  );

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, gap: 24, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
      <PageHeader title="Settings" description="Kept on this device. Reading progress and your library are kept on the server." className="pb-0" />

      <Section title="Reading" description="The reading mode can also be set per series, from the reader.">
        <Row label="Reading mode">
          <Segmented
            value={prefs.mode}
            onChange={(mode) => update({ mode })}
            options={[
              { value: 'vertical', label: 'Vertical', icon: Rows3, testID: 'pref-vertical' },
              { value: 'paged', label: 'Paged', icon: BookOpenText, testID: 'pref-paged' },
            ]}
          />
        </Row>
        <Row label="Page direction" hint="Paged mode">
          <Segmented
            value={prefs.direction}
            onChange={(direction) => update({ direction })}
            options={[
              { value: 'ltr', label: 'Left to right' },
              { value: 'rtl', label: 'Right to left' },
            ]}
          />
        </Row>
        <Row label="Space between pages" hint="Vertical mode">
          <Segmented
            value={prefs.gap}
            onChange={(gap) => update({ gap })}
            options={[
              { value: 0, label: 'None' },
              { value: 8, label: 'Small' },
              { value: 24, label: 'Large' },
            ]}
          />
        </Row>
        <Row label="Page width on large screens" hint="Vertical mode">
          <Segmented
            value={prefs.maxWidth}
            onChange={(maxWidth) => update({ maxWidth })}
            options={[600, 800, 1100, 0].map((w) => ({ value: w, label: w === 0 ? 'Full' : String(w) }))}
          />
        </Row>
        <Row label="Tap the edges to turn pages">{toggle(prefs.tapToTurn, (v) => update({ tapToTurn: v }))}</Row>
        {Platform.OS !== 'web' ? <Row label="Keep the screen on while reading">{toggle(prefs.keepAwake, (v) => update({ keepAwake: v }))}</Row> : null}
        <Row label="Reset per-series modes" hint={`${Object.keys(prefs.seriesMode).length} series have their own mode`} last>
          <Button title="Reset" variant="outline" size="sm" onPress={() => update({ seriesMode: DEFAULT_PREFS.seriesMode })} />
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Theme" last>
          <Segmented
            value={prefs.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'system', label: 'System', icon: Monitor },
              { value: 'dark', label: 'Dark', icon: Moon },
              { value: 'light', label: 'Light', icon: Sun },
            ]}
          />
        </Row>
      </Section>

      <Section title="Server">
        <Row label="ManhuaScraper" hint={account?.server}>
          <Text className="text-sm text-muted-foreground">{serverVersion ? `v${serverVersion}` : ''}</Text>
        </Row>
        <Row label="Signed in as" hint={account?.username ?? 'Logins are off on this server'} last={Platform.OS === 'web'}>
          <Button testID="sign-out" title="Sign out" icon={LogOut} variant="outline" size="sm" onPress={() => void signOut()} />
        </Row>
        {Platform.OS !== 'web' ? (
          <Row label="Image cache" hint="Pages and covers kept for faster loading (offline downloads stay)" last>
            <Button title="Clear" variant="outline" size="sm" onPress={() => void Image.clearDiskCache()} />
          </Row>
        ) : null}
      </Section>

      <Text className="text-center text-xs text-muted-foreground">ManhuaReader {Constants.expoConfig?.version ?? ''}</Text>
    </ScrollView>
  );
}
