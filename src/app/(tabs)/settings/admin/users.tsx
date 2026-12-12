import { UsersSettings } from '@/domains/settings/components/AdminSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminUsersPage() {
  return (
    <SettingsPage title={t('Users')} back="/settings/admin" testID="settings-admin-users-page">
      <UsersSettings />
    </SettingsPage>
  );
}
