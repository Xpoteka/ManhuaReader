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
import { t, tn } from '@/lib/i18n';

export function ReadingSettings() {
  const { prefs, update } = usePrefs();
  const own = Object.keys(prefs.seriesMode).length;
  return (
    <SettingsCard title={t('Reading')} description={t('The reading mode can also be set for one series, from the reader.')}>
      <SettingRow title={t('Reading mode')} below>
        <Segmented
          label={t('Reading mode')}
          value={prefs.mode}
          onChange={(mode) => update({ mode })}
          options={[
            { value: 'vertical', label: t('Vertical'), icon: 'rows', testID: 'pref-vertical' },
            { value: 'paged', label: t('Paged'), icon: 'pages', testID: 'pref-paged' },
          ]}
        />
      </SettingRow>
      <SettingRow title={t('Page direction')} description={t('Paged mode')} below>
        <Segmented
          label={t('Page direction')}
          value={prefs.direction}
          onChange={(direction) => update({ direction })}
          options={[
            { value: 'ltr', label: t('Left to right') },
            { value: 'rtl', label: t('Right to left') },
          ]}
        />
      </SettingRow>
      <SettingRow title={t('Space between pages')} description={t('Vertical mode')} below>
        <Segmented
          label={t('Space between pages')}
          value={prefs.gap}
          onChange={(gap) => update({ gap })}
          options={[
            { value: 0, label: t('None') },
            { value: 8, label: t('Small') },
            { value: 24, label: t('Large') },
          ]}
        />
      </SettingRow>
      <SettingRow title={t('Page width on large screens')} description={t('Vertical mode')} below>
        <Segmented
          label={t('Page width on large screens')}
          value={prefs.maxWidth}
          onChange={(maxWidth) => update({ maxWidth })}
          options={[600, 800, 1100, 0].map((w) => ({ value: w, label: w === 0 ? t('Full') : String(w) }))}
        />
      </SettingRow>
      <SettingRow title={t('Tap the edges to turn pages')} description={t('The middle of the screen still opens the menu.')}>
        <Switch testID="pref-tap" label={t('Tap the edges to turn pages')} value={prefs.tapToTurn} onValueChange={(v) => update({ tapToTurn: v })} />
      </SettingRow>
      {Platform.OS !== 'web' ? (
        <SettingRow title={t('Keep the screen on while reading')}>
          <Switch label={t('Keep the screen on while reading')} value={prefs.keepAwake} onValueChange={(v) => update({ keepAwake: v })} />
        </SettingRow>
      ) : null}
      <SettingRow title={t('Reset per-series modes')} description={tn('{n} series have their own mode', own)} last>
        <Button title={t('Reset')} variant="outline" size="sm" disabled={!own} onPress={() => update({ seriesMode: DEFAULT_PREFS.seriesMode })} />
      </SettingRow>
    </SettingsCard>
  );
}

export function AppearanceSettings() {
  const { prefs, update } = usePrefs();
  return (
    <SettingsCard title={t('Appearance')}>
      <SettingRow title={t('Theme')} description={t('Paper is light, Night is black. The reader is always black.')} below last>
        <Segmented
          label={t('Theme')}
          value={prefs.theme}
          onChange={(theme) => update({ theme })}
          options={[
            { value: 'system', label: t('System'), icon: 'monitor', testID: 'theme-system' },
            { value: 'light', label: t('Paper'), icon: 'sun', testID: 'theme-paper' },
            { value: 'dark', label: t('Night'), icon: 'moon', testID: 'theme-night' },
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
    <SettingsCard title={t('On this device')} description={t('Chapters saved for reading without a connection.')}>
      <SettingRow
        title={t('Saved chapters')}
        description={saved.length ? `${tn('{n} chapters', saved.length)}, ${formatBytes(savedBytes)}` : t('Nothing saved yet')}>
        <Button title={t('Manage')} variant="outline" size="sm" onPress={device.open} testID="manage-saved" />
      </SettingRow>
      <SettingRow title={t('Tidy up after reading')} description={t('A chapter leaves this device a week after you finish it.')} last>
        <Switch label={t('Tidy up after reading')} value={prefs.tidyUp} onValueChange={(v) => update({ tidyUp: v })} />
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
      <SettingsCard title={t('Server')}>
        <SettingRow title={t('ManhuaReader server')} description={host(account?.server)} last={Platform.OS === 'web'}>
          <Text variant="caption" className="text-muted-foreground">
            {serverVersion ? `v${serverVersion}` : ''}
          </Text>
        </SettingRow>
        {Platform.OS !== 'web' ? (
          <SettingRow title={t('Image cache')} description={cleared ? t('Cleared.') : t('Pages and covers kept for faster loading. Saved chapters stay.')} last>
            <Button title={t('Clear')} variant="outline" size="sm" onPress={() => void Image.clearDiskCache().then(() => setCleared(true))} />
          </SettingRow>
        ) : null}
      </SettingsCard>
      <Text variant="caption" className="text-center text-muted-foreground" testID="app-version">
        ManhuaReader {Constants.expoConfig?.version ?? ''}
      </Text>
    </View>
  );
}
