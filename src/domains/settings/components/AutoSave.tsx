/** "Automatic saving" (apps, 1.49.0): the one place for what is saved on this device by itself. */
import { SettingRow, SettingsCard } from './SettingsCard';
import { type AutoSavePrefs, limitChoices, pickAutoSave } from '../model/autoSave';
import { autoSaveName } from '../model/autoSaveName';
import { formatBytes } from '@/domains/reader/model/offline-types';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Switch } from '@/shared/ui/atoms/switch';
import { t, tn } from '@/shared/i18n/i18n';

function line(p: AutoSavePrefs): string {
  if (p.autoSave === 'off') return t('Nothing is saved by itself. What is saved stays.');
  if (p.autoSave === 'next') return t('The next chapters of the three series you read last are always ready. They leave once you have read on.');
  return p.autoSaveSeries
    ? tn('Every unread chapter of the {n} series you read last.', p.autoSaveSeries)
    : t('Every unread chapter of the series you are reading.');
}

const limitName = (mb: number) => (mb === 0 ? t('No limit') : mb >= 1000 ? t('{n} GB', { n: mb / 1000 }) : t('{n} MB', { n: mb }));

export function AutoSaveCard({
  value,
  used,
  whole,
  tidyUp,
  onChange,
}: {
  value: AutoSavePrefs;
  /** What chapters saved by themselves take now, in bytes. */
  used: number;
  /** How many series are kept whole ("Keep on this device" on their page). */
  whole: number;
  tidyUp: boolean;
  onChange: (patch: Partial<AutoSavePrefs> & { tidyUp?: boolean }) => void;
}) {
  const on = value.autoSave !== 'off';
  return (
    <SettingsCard
      title={t('Automatic saving')}
      description={
        whole
          ? tn('{n} series are also kept whole. Change that on their page, under About.', whole)
          : t('To keep one series whole, turn on “Keep on this device” on its page, under About.')
      }>
      <SettingRow title={t('Save by itself')} description={line(value)} below>
        <Segmented
          label={t('Save by itself')}
          value={value.autoSave}
          onChange={(v) => onChange(pickAutoSave(value, v))}
          options={(['off', 'next', 'all'] as const).map((v) => ({ value: v, label: autoSaveName(v), testID: `auto-save-${v}` }))}
        />
      </SettingRow>
      {on ? (
        <SettingRow
          title={t('Storage limit')}
          description={t('{used} used. At the limit nothing more is saved by itself.', { used: formatBytes(used) })}
          below>
          <Segmented
            size="sm"
            label={t('Storage limit')}
            value={value.autoSaveMb}
            onChange={(autoSaveMb) => onChange({ autoSaveMb })}
            options={limitChoices(value.autoSaveMb).map((mb) => ({ value: mb, label: limitName(mb), testID: `auto-save-limit-${mb}` }))}
          />
        </SettingRow>
      ) : null}
      {on || whole ? (
        <SettingRow title={t('Wi-Fi only')} description={t('Saves nothing by itself on mobile data.')}>
          <Switch testID="pref-wifi-only-sync" label={t('Wi-Fi only')} value={value.wifiOnlySync} onValueChange={(v) => onChange({ wifiOnlySync: v })} />
        </SettingRow>
      ) : null}
      <SettingRow title={t('Tidy up after reading')} description={t('A chapter leaves this device a week after you finish it.')} last>
        <Switch testID="tidy-up" label={t('Tidy up after reading')} value={tidyUp} onValueChange={(v) => onChange({ tidyUp: v })} />
      </SettingRow>
    </SettingsCard>
  );
}
