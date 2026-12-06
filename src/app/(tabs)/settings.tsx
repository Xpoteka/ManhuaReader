/** Settings: reading, appearance, the account, this device, and (admins) the server. One hairline Card per subject. */
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';

import { AccountSettings } from '@/components/AccountSettings';
import { AdminSettings } from '@/components/AdminSettings';
import { ListsSettings } from '@/components/ListsSettings';
import { host, useTabBarSpace } from '@/components/AppNav';
import { useDeviceSheet } from '@/components/DeviceSheet';
import { PageHeader } from '@/components/PageHeader';
import { SettingRow, SettingsCard } from '@/components/SettingsCard';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { useDownloads } from '@/lib/downloads';
import { WIDE_SCREEN } from '@/lib/layout';
import { formatBytes } from '@/lib/offline-types';
import { DEFAULT_PREFS, usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';

export default function Settings() {
  const { account, client } = useSession();
  const { prefs, update } = usePrefs();
  const downloads = useDownloads();
  const device = useDeviceSheet();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  const barSpace = useTabBarSpace();
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    client?.me().then((m) => setServerVersion(m.version)).catch(() => setServerVersion(null));
  }, [client]);

  const own = Object.keys(prefs.seriesMode).length;
  const saved = Object.values(downloads.index);
  const savedBytes = saved.reduce((n, e) => n + e.bytes, 0);
  const admin = account?.role === 'admin';

  const reading = (
    <SettingsCard title="Reading" description="The reading mode can also be set for one series, from the reader.">
      <SettingRow title="Reading mode" below>
        <Segmented
          label="Reading mode"
          value={prefs.mode}
          onChange={(mode) => update({ mode })}
          options={[
            { value: 'vertical', label: 'Vertical', icon: 'rows', testID: 'pref-vertical' },
            { value: 'paged', label: 'Paged', icon: 'pages', testID: 'pref-paged' },
          ]}
        />
      </SettingRow>
      <SettingRow title="Page direction" description="Paged mode" below>
        <Segmented
          label="Page direction"
          value={prefs.direction}
          onChange={(direction) => update({ direction })}
          options={[
            { value: 'ltr', label: 'Left to right' },
            { value: 'rtl', label: 'Right to left' },
          ]}
        />
      </SettingRow>
      <SettingRow title="Space between pages" description="Vertical mode" below>
        <Segmented
          label="Space between pages"
          value={prefs.gap}
          onChange={(gap) => update({ gap })}
          options={[
            { value: 0, label: 'None' },
            { value: 8, label: 'Small' },
            { value: 24, label: 'Large' },
          ]}
        />
      </SettingRow>
      <SettingRow title="Page width on large screens" description="Vertical mode" below>
        <Segmented
          label="Page width on large screens"
          value={prefs.maxWidth}
          onChange={(maxWidth) => update({ maxWidth })}
          options={[600, 800, 1100, 0].map((w) => ({ value: w, label: w === 0 ? 'Full' : String(w) }))}
        />
      </SettingRow>
      <SettingRow title="Tap the edges to turn pages" description="The middle of the screen still opens the menu.">
        <Switch testID="pref-tap" label="Tap the edges to turn pages" value={prefs.tapToTurn} onValueChange={(v) => update({ tapToTurn: v })} />
      </SettingRow>
      {Platform.OS !== 'web' ? (
        <SettingRow title="Keep the screen on while reading">
          <Switch label="Keep the screen on while reading" value={prefs.keepAwake} onValueChange={(v) => update({ keepAwake: v })} />
        </SettingRow>
      ) : null}
      <SettingRow title="Reset per-series modes" description={`${own} ${own === 1 ? 'series has its' : 'series have their'} own mode`} last>
        <Button title="Reset" variant="outline" size="sm" disabled={!own} onPress={() => update({ seriesMode: DEFAULT_PREFS.seriesMode })} />
      </SettingRow>
    </SettingsCard>
  );

  const appearance = (
    <SettingsCard title="Appearance">
      <SettingRow title="Theme" description="Paper is light, Night is black. The reader is always black." below last>
        <Segmented
          label="Theme"
          value={prefs.theme}
          onChange={(theme) => update({ theme })}
          options={[
            { value: 'system', label: 'System', icon: 'monitor', testID: 'theme-system' },
            { value: 'light', label: 'Paper', icon: 'sun', testID: 'theme-paper' },
            { value: 'dark', label: 'Night', icon: 'moon', testID: 'theme-night' },
          ]}
        />
      </SettingRow>
    </SettingsCard>
  );

  const onDevice = downloads.supported ? (
    <SettingsCard title="On this device" description="Chapters saved for reading without a connection.">
      <SettingRow title="Saved chapters" description={saved.length ? `${saved.length} ${saved.length === 1 ? 'chapter' : 'chapters'}, ${formatBytes(savedBytes)}` : 'Nothing saved yet'}>
        <Button title="Manage" variant="outline" size="sm" onPress={device.open} testID="manage-saved" />
      </SettingRow>
      <SettingRow title="Tidy up after reading" description="A chapter leaves this device a week after you finish it." last>
        <Switch label="Tidy up after reading" value={prefs.tidyUp} onValueChange={(v) => update({ tidyUp: v })} />
      </SettingRow>
    </SettingsCard>
  ) : null;

  const server = (
    <SettingsCard title="Server">
      <SettingRow title="ManhuaReader server" description={host(account?.server)} last={Platform.OS === 'web'}>
        <Text variant="caption" className="text-muted-foreground">
          {serverVersion ? `v${serverVersion}` : ''}
        </Text>
      </SettingRow>
      {Platform.OS !== 'web' ? (
        <SettingRow title="Image cache" description={cleared ? 'Cleared.' : 'Pages and covers kept for faster loading. Saved chapters stay.'} last>
          <Button
            title="Clear"
            variant="outline"
            size="sm"
            onPress={() => void Image.clearDiskCache().then(() => setCleared(true))}
          />
        </SettingRow>
      ) : null}
    </SettingsCard>
  );

  const left = (
    <View className="gap-6">
      {reading}
      {appearance}
    </View>
  );
  const right = (
    <View className="gap-6">
      <AccountSettings />
      <ListsSettings />
      {admin ? <AdminSettings /> : null}
      {onDevice}
      {server}
    </View>
  );

  return (
    <ScrollView
      testID="settings"
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingHorizontal: wide ? 32 : 16, paddingBottom: barSpace + 40, gap: 24, maxWidth: wide ? 1100 : 680, width: '100%', alignSelf: 'center' }}>
      <PageHeader
        title="Settings"
        testID="page-title"
        description={
          admin
            ? 'Kept on this device. Your progress and your library are kept on the server, and admins set it up below.'
            : 'Kept on this device. Your reading progress and your library are kept on the server.'
        }
        className="pb-0"
      />
      {wide ? (
        <View className="flex-row items-start gap-6">
          <View className="flex-1">{left}</View>
          <View className="flex-1">{right}</View>
        </View>
      ) : (
        <>
          {left}
          {right}
        </>
      )}
      <Text variant="caption" className="text-center text-muted-foreground">
        ManhuaReader {Constants.expoConfig?.version ?? ''}
      </Text>
    </ScrollView>
  );
}
