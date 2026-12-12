import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { AppearanceSettings } from '@/domains/settings/components/SettingsSections';
import { t } from '@/shared/i18n/i18n';

export default function AppearancePage() {
  return (
    <SettingsPage title={t('Appearance')} description={t('Kept on this device.')} testID="settings-appearance-page">
      <AppearanceSettings />
    </SettingsPage>
  );
}
