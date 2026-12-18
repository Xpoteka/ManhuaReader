import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { ReaderStartSettings, ReadingSettings } from '@/domains/settings/components/SettingsSections';
import { t } from '@/shared/i18n/i18n';

export default function ReadingPage() {
  return (
    <SettingsPage title={t('Reading')} description={t('Kept on this device.')} testID="settings-reading-page">
      <ReaderStartSettings />
      <ReadingSettings />
    </SettingsPage>
  );
}
