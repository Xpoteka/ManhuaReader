import { ChaptarrSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminChaptarrPage() {
  return (
    <SettingsPage title="Chaptarr" back="/settings/admin" testID="settings-admin-chaptarr-page">
      <ChaptarrSettings />
    </SettingsPage>
  );
}
