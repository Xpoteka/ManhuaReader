import { SettingsPage } from '@/components/SettingsNav';
import { AboutSettings } from '@/components/SettingsSections';

export default function AboutPage() {
  return (
    <SettingsPage title="About" testID="settings-about-page">
      <AboutSettings />
    </SettingsPage>
  );
}
