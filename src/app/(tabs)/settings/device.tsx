import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { DeviceSettings } from '@/domains/settings/components/SettingsSections';
import { t } from '@/shared/i18n/i18n';

export default function DevicePage() {
  return (
    <SettingsPage title={t('On this device')} testID="settings-device-page">
      <DeviceSettings />
    </SettingsPage>
  );
}
