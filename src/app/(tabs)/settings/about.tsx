import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { AboutSettings } from '@/domains/settings/components/SettingsSections';
import { t } from '@/shared/i18n/i18n';

export default function AboutPage() {
  return (
    <SettingsPage title={t('About')} testID="settings-about-page">
      <AboutSettings />
    </SettingsPage>
  );
}
