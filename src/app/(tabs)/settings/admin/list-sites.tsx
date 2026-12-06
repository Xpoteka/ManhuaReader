import { ListSitesSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminListSitesPage() {
  return (
    <SettingsPage title="List sites" back="/settings/admin" testID="settings-admin-list-sites-page">
      <ListSitesSettings />
    </SettingsPage>
  );
}
