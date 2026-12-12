import { ListSitesSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AdminListSitesPage() {
  return (
    <SettingsPage title={t('List sites')} back="/settings/admin" testID="settings-admin-list-sites-page">
      <ListSitesSettings />
    </SettingsPage>
  );
}
