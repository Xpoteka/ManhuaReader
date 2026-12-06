import { SettingsPage } from '@/components/SettingsNav';
import { AppearanceSettings } from '@/components/SettingsSections';

export default function AppearancePage() {
  return (
    <SettingsPage title="Appearance" description="Kept on this device." testID="settings-appearance-page">
      <AppearanceSettings />
    </SettingsPage>
  );
}
