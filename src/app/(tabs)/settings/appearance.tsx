import { SettingsPage } from '@/components/SettingsNav';
import { AppearanceSettings } from '@/components/SettingsSections';
import { t } from '@/lib/i18n';

export default function AppearancePage() {
  return (
    <SettingsPage title={t('Appearance')} description={t('Kept on this device.')} testID="settings-appearance-page">
      <AppearanceSettings />
    </SettingsPage>
  );
}
