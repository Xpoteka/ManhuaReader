import { SettingsPage } from '@/components/SettingsNav';
import { ReadingSettings } from '@/components/SettingsSections';

export default function ReadingPage() {
  return (
    <SettingsPage title="Reading" description="Kept on this device." testID="settings-reading-page">
      <ReadingSettings />
    </SettingsPage>
  );
}
