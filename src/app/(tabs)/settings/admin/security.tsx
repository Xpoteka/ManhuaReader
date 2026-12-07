import { AdminSecuritySettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminSecurityPage() {
  return (
    <SettingsPage
      title="Security"
      description="Using ManhuaReader from the internet, and who signed in when."
      back="/settings/admin"
      testID="settings-admin-security-page">
      <AdminSecuritySettings />
    </SettingsPage>
  );
}
