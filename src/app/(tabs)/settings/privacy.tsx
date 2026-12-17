import { PrivacyPolicy } from '@/domains/settings/components/PrivacyPolicy';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function PrivacyPage() {
  return (
    <SettingsPage title={t('Privacy')} description={t('What ManhuaReader keeps, where, and who sees it.')} testID="settings-privacy-page">
      <PrivacyPolicy />
    </SettingsPage>
  );
}
