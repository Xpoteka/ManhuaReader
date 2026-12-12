import { UsersSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AdminUsersPage() {
  return (
    <SettingsPage title={t('Users')} back="/settings/admin" testID="settings-admin-users-page">
      <UsersSettings />
    </SettingsPage>
  );
}
