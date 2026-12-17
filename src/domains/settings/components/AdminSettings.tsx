/**
 * Admin-only parts of Settings: the library folders and metadata, the optional connection to
 * ManhuaScraper, the list sites and the accounts. Everything is kept on the ManhuaReader server.
 */
import { ChaptarrSettings } from './admin/ChaptarrSettings';
import { LibrarySettings } from './admin/LibrarySettings';
import { ListSitesSettings } from './admin/ListSitesSettings';
import { ScraperSettings } from './admin/ScraperSettings';
import { UsersSettings } from './admin/UsersSettings';

export { ChaptarrSettings, LibrarySettings, ListSitesSettings, ScraperSettings, UsersSettings };

export function AdminSettings() {
  return (
    <>
      <LibrarySettings />
      <ScraperSettings />
      <ChaptarrSettings />
      <ListSitesSettings />
      <UsersSettings />
    </>
  );
}
