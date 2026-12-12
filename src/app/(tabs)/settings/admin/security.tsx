import { AdminSecuritySettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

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
