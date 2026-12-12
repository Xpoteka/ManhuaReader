import { ListsSettings } from '@/components/ListsSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function ListsPage() {
  return (
    <SettingsPage title={t('Lists')} description={t('Sync your AniList or MyAnimeList: saved series, chapters read and ratings.')} testID="settings-lists-page">
      <ListsSettings always />
    </SettingsPage>
  );
}
