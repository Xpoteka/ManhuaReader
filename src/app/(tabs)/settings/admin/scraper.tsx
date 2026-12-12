import { ScraperSettings } from '@/domains/settings/components/AdminSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AdminScraperPage() {
  return (
    <SettingsPage title={t('ManhuaScraper')} back="/settings/admin" testID="settings-admin-scraper-page">
      <ScraperSettings />
    </SettingsPage>
  );
}
