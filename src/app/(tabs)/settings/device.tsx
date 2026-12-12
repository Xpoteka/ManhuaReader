import { SettingsPage } from '@/components/SettingsNav';
import { DeviceSettings } from '@/components/SettingsSections';
import { t } from '@/lib/i18n';

export default function DevicePage() {
  return (
    <SettingsPage title={t('On this device')} testID="settings-device-page">
      <DeviceSettings />
    </SettingsPage>
  );
}
