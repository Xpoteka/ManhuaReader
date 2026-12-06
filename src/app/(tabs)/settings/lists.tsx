import { ListsSettings } from '@/components/ListsSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function ListsPage() {
  return (
    <SettingsPage title="Lists" description="Sync your AniList or MyAnimeList: saved series, chapters read and ratings." testID="settings-lists-page">
      <ListsSettings always />
    </SettingsPage>
  );
}
