/**
 * The parts of Settings kept on this device or about it: reading, appearance, chapters saved on this
 * device, and the server and app versions. Each is a hairline Card on its own settings page.
 */
import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { host } from '@/domains/shell/components/AppNav';
import { useDeviceSheet } from '@/domains/reader/components/DeviceSheet';
import { SettingRow, SettingsCard } from './SettingsCard';
import { openSetting, useWideSettings } from './SettingsNav';
import { tap } from '@/shared/lib/taps';
import { Button } from '@/shared/ui/molecules/button';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { Text } from '@/shared/ui/atoms/text';
import { connectionNote, useLite } from '@/shared/lib/connection';
import { useDownloadsIndex } from '@/domains/reader/hooks/downloads';
import { useMe } from '@/shared/session/me';
import { formatBytes } from '@/domains/reader/model/offline-types';
import { DEFAULT_PREFS, usePrefs } from '../hooks/prefs';
import { clearPictures, LIMIT_MB, storageUse } from '@/domains/reader/services/pictureCache';
import { useSession } from '@/shared/session/session';
import { N_, t, tn } from '@/shared/i18n/i18n';
import { COMIC_KINDS, type ComicKind } from '../model/readerStart';

const KIND_NAMES: Record<ComicKind, string> = { manga: N_('Manga'), manhwa: N_('Manhwa'), manhua: N_('Manhua'), other: N_('Other comics') };
const KIND_LINES: Record<ComicKind, string | undefined> = { manga: undefined, manhwa: N_('Also webtoons'), manhua: undefined, other: N_('Series of no known kind') };

/** How the reader starts, by the series' kind, and how ebooks open (1.36.0, readerStart.ts). */
export function ReaderStartSettings() {
  const { prefs, update } = usePrefs();
  return (
    <SettingsCard
      title={t('How the reader starts')}
      description={t('Each series opens by its kind. Switching the mode or the direction in the reader keeps it for that series.')}>
      {COMIC_KINDS.map((kind) => (
        <SettingRow key={kind} title={t(KIND_NAMES[kind])} description={KIND_LINES[kind] ? t(KIND_LINES[kind]) : undefined} below>
          <Segmented
            label={t('How {kind} starts', { kind: t(KIND_NAMES[kind]) })}
            value={prefs.starts[kind]}
            onChange={(v) => update({ starts: { ...prefs.starts, [kind]: v } })}
            options={[
              { value: 'vertical', label: t('Vertical'), icon: 'rows', testID: `start-${kind}-vertical` },
              { value: 'paged', label: t('Paged'), icon: 'pages', testID: `start-${kind}-paged` },
              { value: 'paged-rtl', label: t('Right to left'), testID: `start-${kind}-rtl` },
            ]}
          />
        </SettingRow>
      ))}
      <SettingRow title={t('Ebooks')} description={t('Also set in the book reader.')} below last>
        <Segmented
          label={t('How ebooks start')}
          value={prefs.bookFlow}
          onChange={(bookFlow) => update({ bookFlow })}
          options={[
            { value: 'pages', label: t('Pages'), icon: 'pages', testID: 'start-ebook-pages' },
            { value: 'scroll', label: t('Scroll'), icon: 'rows', testID: 'start-ebook-scroll' },
          ]}
        />
      </SettingRow>
    </SettingsCard>
  );
}

export function ReadingSettings() {
  const { prefs, update } = usePrefs();
  const own = new Set([...Object.keys(prefs.seriesMode), ...Object.keys(prefs.seriesDirection)]).size;
  return (
    <SettingsCard title={t('Reading')}>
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
      <PictureQualityRow />
      <SettingRow title={t('Tap the edges to turn pages')} description={t('The middle of the screen still opens the menu.')}>
        <Switch testID="pref-tap" label={t('Tap the edges to turn pages')} value={prefs.tapToTurn} onValueChange={(v) => update({ tapToTurn: v })} />
      </SettingRow>
      <SettingRow title={t('Dark paper at night')} description={t('Dims bright pages slightly to save battery on OLED screens and reduce glare.')}>
        <Switch testID="pref-dark-paper" label={t('Dark paper at night')} value={prefs.darkPaper} onValueChange={(v) => update({ darkPaper: v })} />
      </SettingRow>
      {Platform.OS !== 'web' ? (
        <SettingRow title={t('Keep the screen on while reading')}>
          <Switch label={t('Keep the screen on while reading')} value={prefs.keepAwake} onValueChange={(v) => update({ keepAwake: v })} />
        </SettingRow>
      ) : null}
      <SettingRow title={t('Reset per-series modes')} description={tn('{n} series have their own mode', own)} last>
        <Button title={t('Reset')} variant="outline" size="sm" disabled={!own} onPress={() => update({ seriesMode: DEFAULT_PREFS.seriesMode, seriesDirection: DEFAULT_PREFS.seriesDirection })} />
      </SettingRow>
    </SettingsCard>
  );
}

/** Lighter pages on mobile data and slow connections, always, or never (1.25.0, connection.ts). */
function PictureQualityRow() {
  const { prefs, update } = usePrefs();
  const lite = useLite();
  const note = connectionNote();
  const description =
    prefs.pictureQuality === 'saver'
      ? t('Lighter pages and covers everywhere: about half the data.')
      : prefs.pictureQuality === 'best'
        ? t('The scans as they are, also on mobile data: up to five times the data and space.')
        : lite
          ? note === 'cellular'
            ? t('On mobile data now: lighter pages, fewer loaded ahead.')
            : t('The connection is slow now: lighter pages, fewer loaded ahead.')
          : t('Sharp pages at a fraction of the scans’ size, lighter on mobile data or a slow connection.');
  return (
    <SettingRow title={t('Picture quality')} description={description} below>
      <Segmented
        label={t('Picture quality')}
        value={prefs.pictureQuality}
        onChange={(pictureQuality) => update({ pictureQuality })}
        options={[
          { value: 'auto', label: t('Automatic'), testID: 'quality-auto' },
          { value: 'saver', label: t('Data saver'), testID: 'quality-saver' },
          { value: 'best', label: t('Best'), testID: 'quality-best' },
        ]}
      />
    </SettingRow>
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
  const downloads = useDownloadsIndex();
  const device = useDeviceSheet();
  // walk the cache/chapters folders after the navigation transition settles so opening Settings never stutters
  const [use, setUse] = useState<{ kept: number; saved: number } | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    if (!downloads.supported) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const raf = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        if (live) setUse(storageUse());
      }, 0);
    });
    return () => {
      live = false;
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [downloads.supported]);
  if (!downloads.supported) return null;
  const saved = Object.values(downloads.index);
  const pinned = saved.filter((e) => e.source !== 'ring');
  const ring = saved.filter((e) => e.source === 'ring');
  const savedBytes = pinned.reduce((n, e) => n + e.bytes, 0);
  const ringBytes = ring.reduce((n, e) => n + e.bytes, 0);
  const clear = () => {
    setClearing(true);
    void clearPictures()
      .catch(() => {})
      .finally(() => {
        setTimeout(() => {
          setUse(storageUse());
          setClearing(false);
        }, 0);
      });
  };
  return (
    <View className="gap-6">
      <SettingsCard title={t('Storage')} description={t('What ManhuaReader keeps on this device.')}>
        <SettingRow
          title={t('Pictures kept for speed')}
          description={t('{used} of at most {limit} MB. Covers and the pages of the last few chapters you read, so they show at once. The oldest make room on their own.', {
            used: use ? formatBytes(use.kept) : '…',
            limit: LIMIT_MB,
          })}>
          <Button title={clearing ? t('Clearing…') : t('Clear')} variant="outline" size="sm" disabled={clearing} onPress={clear} testID="clear-pictures" />
        </SettingRow>
        <SettingRow
          title={t('Saved chapters')}
          description={
            pinned.length ? t('{chapters}, {size}. Only these are kept for good.', { chapters: tn('{n} chapters', pinned.length), size: formatBytes(savedBytes) }) : t('Nothing saved yet')
          }>
          <Button title={t('Manage')} variant="outline" size="sm" onPress={device.open} testID="manage-saved" />
        </SettingRow>
        <SettingRow
          title={t('Offline quality')}
          description={t('Compact and Balanced keep chapters 5 to 10 times smaller on this device.')}
          below>
          <Segmented
            label={t('Offline quality')}
            value={prefs.offlineQuality}
            onChange={(offlineQuality) => update({ offlineQuality })}
            options={[
              { value: 'compact', label: t('Compact'), testID: 'offline-quality-compact' },
              { value: 'balanced', label: t('Balanced'), testID: 'offline-quality-balanced' },
              { value: 'original', label: t('Original'), testID: 'offline-quality-original' },
            ]}
          />
        </SettingRow>
        <SettingRow
          title={t('Commute buffer')}
          description={
            prefs.commuteBufferMb === 0
              ? t('Off. Turn on to keep the next chapters of active series ready for trains and tunnels.')
              : t('{used} of {limit} MB used. Automatically stages the next chapters of active series and removes old ones once read.', {
                  used: formatBytes(ringBytes),
                  limit: prefs.commuteBufferMb,
                })
          }
          below>
          <Segmented
            label={t('Commute buffer')}
            value={prefs.commuteBufferMb}
            onChange={(commuteBufferMb) => update({ commuteBufferMb })}
            options={[
              { value: 0, label: t('Off'), testID: 'commute-buffer-0' },
              { value: 50, label: '50 MB', testID: 'commute-buffer-50' },
              { value: 100, label: '100 MB', testID: 'commute-buffer-100' },
              { value: 200, label: '200 MB', testID: 'commute-buffer-200' },
            ]}
          />
        </SettingRow>
        <SettingRow
          title={t('Wi-Fi only auto-save')}
          description={t('Pre-stages commute chapters only on Wi-Fi so mobile battery and data stay untouched.')}>
          <Switch testID="pref-wifi-only-sync" label={t('Wi-Fi only auto-save')} value={prefs.wifiOnlySync} onValueChange={(v) => update({ wifiOnlySync: v })} />
        </SettingRow>
        <SettingRow title={t('Tidy up after reading')} description={t('A chapter leaves this device a week after you finish it.')} last>
          <Switch label={t('Tidy up after reading')} value={prefs.tidyUp} onValueChange={(v) => update({ tidyUp: v })} />
        </SettingRow>
      </SettingsCard>
    </View>
  );
}

export function AboutSettings() {
  const { account } = useSession();
  const { me } = useMe();
  const serverVersion = me?.version ?? null;
  const wide = useWideSettings();
  const taps = useRef<number[]>([]);
  const onVersionTap = () => {
    const next = tap(taps.current, Date.now());
    taps.current = next.taps;
    if (next.unlocked) openSetting('/settings/realm', wide);
  };
  return (
    <View className="gap-6">
      <SettingsCard title={t('Server')}>
        <SettingRow title={t('ManhuaReader server')} description={host(account?.server)} last>
          <Text variant="caption" className="text-muted-foreground">
            {serverVersion ? `v${serverVersion}` : ''}
          </Text>
        </SettingRow>
      </SettingsCard>
      {/* seven quick taps open the cultivation realm (1.31.0), like Android's build number */}
      <Pressable onPress={onVersionTap} accessible={false} className="self-center px-4 py-2">
        <Text variant="caption" className="text-center text-muted-foreground" testID="app-version">
          ManhuaReader {Constants.expoConfig?.version ?? ''}
        </Text>
      </Pressable>
    </View>
  );
}
