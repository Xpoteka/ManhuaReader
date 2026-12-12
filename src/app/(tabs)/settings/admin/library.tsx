import { LibrarySettings } from '@/components/AdminSettings';
import { AdultCheckSettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AdminLibraryPage() {
  return (
    <SettingsPage title={t('Library folders')} back="/settings/admin" testID="settings-admin-library-page">
      <LibrarySettings />
      <AdultCheckSettings />
    </SettingsPage>
  );
}
