import { SettingsPage } from '@/components/SettingsNav';
import { AboutSettings } from '@/components/SettingsSections';
import { t } from '@/lib/i18n';

export default function AboutPage() {
  return (
    <SettingsPage title={t('About')} testID="settings-about-page">
      <AboutSettings />
    </SettingsPage>
  );
}
