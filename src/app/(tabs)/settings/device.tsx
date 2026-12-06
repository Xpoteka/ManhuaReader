import { SettingsPage } from '@/components/SettingsNav';
import { DeviceSettings } from '@/components/SettingsSections';

export default function DevicePage() {
  return (
    <SettingsPage title="On this device" testID="settings-device-page">
      <DeviceSettings />
    </SettingsPage>
  );
}
