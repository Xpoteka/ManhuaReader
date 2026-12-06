import { ScraperSettings } from '@/components/AdminSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AdminScraperPage() {
  return (
    <SettingsPage title="ManhuaScraper" back="/settings/admin" testID="settings-admin-scraper-page">
      <ScraperSettings />
    </SettingsPage>
  );
}
