import { LibrarySettings } from '@/domains/settings/components/AdminSettings';
import { AdultCheckSettings } from '@/domains/account/components/SecuritySettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminLibraryPage() {
  return (
    <SettingsPage title={t('Library folders')} back="/settings/admin" testID="settings-admin-library-page">
      <LibrarySettings />
      <AdultCheckSettings />
    </SettingsPage>
  );
}
