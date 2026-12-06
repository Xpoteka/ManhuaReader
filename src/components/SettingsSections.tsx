/**
 * The parts of Settings kept on this device or about it: reading, appearance, chapters saved on this
 * device, and the server and app versions. Each is a hairline Card on its own settings page.
 */
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { host } from '@/components/AppNav';
import { useDeviceSheet } from '@/components/DeviceSheet';
import { SettingRow, SettingsCard } from '@/components/SettingsCard';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { useDownloads } from '@/lib/downloads';
import { useMe } from '@/lib/me';
import { formatBytes } from '@/lib/offline-types';
import { DEFAULT_PREFS, usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';

export function ReadingSettings() {
  const { prefs, update } = usePrefs();
  const own = Object.keys(prefs.seriesMode).length;
  return (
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
}

export function AppearanceSettings() {
  const { prefs, update } = usePrefs();
  return (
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
}

/** Saved chapters (apps only; null on the web). */
export function DeviceSettings() {
  const { prefs, update } = usePrefs();
  const downloads = useDownloads();
  const device = useDeviceSheet();
  if (!downloads.supported) return null;
  const saved = Object.values(downloads.index);
  const savedBytes = saved.reduce((n, e) => n + e.bytes, 0);
  return (
    <SettingsCard title="On this device" description="Chapters saved for reading without a connection.">
      <SettingRow
        title="Saved chapters"
        description={saved.length ? `${saved.length} ${saved.length === 1 ? 'chapter' : 'chapters'}, ${formatBytes(savedBytes)}` : 'Nothing saved yet'}>
        <Button title="Manage" variant="outline" size="sm" onPress={device.open} testID="manage-saved" />
      </SettingRow>
      <SettingRow title="Tidy up after reading" description="A chapter leaves this device a week after you finish it." last>
        <Switch label="Tidy up after reading" value={prefs.tidyUp} onValueChange={(v) => update({ tidyUp: v })} />
      </SettingRow>
    </SettingsCard>
  );
}

export function AboutSettings() {
  const { account } = useSession();
  const { me } = useMe();
  const serverVersion = me?.version ?? null;
  const [cleared, setCleared] = useState(false);
  return (
    <View className="gap-6">
      <SettingsCard title="Server">
        <SettingRow title="ManhuaReader server" description={host(account?.server)} last={Platform.OS === 'web'}>
          <Text variant="caption" className="text-muted-foreground">
            {serverVersion ? `v${serverVersion}` : ''}
          </Text>
        </SettingRow>
        {Platform.OS !== 'web' ? (
          <SettingRow title="Image cache" description={cleared ? 'Cleared.' : 'Pages and covers kept for faster loading. Saved chapters stay.'} last>
            <Button title="Clear" variant="outline" size="sm" onPress={() => void Image.clearDiskCache().then(() => setCleared(true))} />
          </SettingRow>
        ) : null}
      </SettingsCard>
      <Text variant="caption" className="text-center text-muted-foreground" testID="app-version">
        ManhuaReader {Constants.expoConfig?.version ?? ''}
      </Text>
    </View>
  );
}
