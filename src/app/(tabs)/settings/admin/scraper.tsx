import { ScraperSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AdminScraperPage() {
  return (
    <SettingsPage title={t('ManhuaScraper')} back="/settings/admin" testID="settings-admin-scraper-page">
      <ScraperSettings />
    </SettingsPage>
  );
}
