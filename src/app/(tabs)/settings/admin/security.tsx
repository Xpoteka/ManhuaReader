import { AdminSecuritySettings } from '@/domains/account/components/SecuritySettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminSecurityPage() {
  return (
    <SettingsPage
      title={t('Security')}
      description={t('Using ManhuaReader from the internet, and who signed in when.')}
      back="/settings/admin"
      testID="settings-admin-security-page">
      <AdminSecuritySettings />
    </SettingsPage>
  );
}
