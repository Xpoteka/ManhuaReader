import { ChaptarrSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AdminChaptarrPage() {
  return (
    <SettingsPage title={t('Chaptarr')} back="/settings/admin" testID="settings-admin-chaptarr-page">
      <ChaptarrSettings />
    </SettingsPage>
  );
}
