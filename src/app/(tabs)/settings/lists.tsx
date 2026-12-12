import { ListsSettings } from '@/domains/lists/components/ListsSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function ListsPage() {
  return (
    <SettingsPage title={t('Lists')} description={t('Sync your AniList or MyAnimeList: saved series, chapters read and ratings.')} testID="settings-lists-page">
      <ListsSettings always />
    </SettingsPage>
  );
}
