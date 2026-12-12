import { SettingsPage } from '@/components/SettingsNav';
import { ReadingSettings } from '@/components/SettingsSections';
import { t } from '@/lib/i18n';

export default function ReadingPage() {
  return (
    <SettingsPage title={t('Reading')} description={t('Kept on this device.')} testID="settings-reading-page">
      <ReadingSettings />
    </SettingsPage>
  );
}
