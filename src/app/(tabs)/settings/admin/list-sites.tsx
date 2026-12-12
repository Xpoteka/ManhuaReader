import { ListSitesSettings } from '@/domains/settings/components/AdminSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminListSitesPage() {
  return (
    <SettingsPage title={t('List sites')} back="/settings/admin" testID="settings-admin-list-sites-page">
      <ListSitesSettings />
    </SettingsPage>
  );
}
