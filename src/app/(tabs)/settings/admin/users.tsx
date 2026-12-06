import { UsersSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminUsersPage() {
  return (
    <SettingsPage title="Users" back="/settings/admin" testID="settings-admin-users-page">
      <UsersSettings />
    </SettingsPage>
  );
}
