import { LibrarySettings } from '@/components/AdminSettings';
import { AdultCheckSettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminLibraryPage() {
  return (
    <SettingsPage title="Library folders" back="/settings/admin" testID="settings-admin-library-page">
      <LibrarySettings />
      <AdultCheckSettings />
    </SettingsPage>
  );
}
