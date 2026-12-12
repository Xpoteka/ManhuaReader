import { ChaptarrSettings } from '@/domains/settings/components/AdminSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminChaptarrPage() {
  return (
    <SettingsPage title={t('Chaptarr')} back="/settings/admin" testID="settings-admin-chaptarr-page">
      <ChaptarrSettings />
    </SettingsPage>
  );
}
