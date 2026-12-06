/** Admin: everything only admins set up, each on its own page. */
import { Redirect } from 'expo-router';

import { adminItems, MenuGroup, SettingsPage, useWideSettings } from '@/components/SettingsNav';
import { useMe } from '@/lib/me';
import { useSession } from '@/lib/session';

export default function AdminPage() {
  const wide = useWideSettings();
  const { me } = useMe();
  const { account } = useSession();
  if ((me?.role ?? account?.role) !== 'admin') return <Redirect href="/settings" />;
  return (
    <SettingsPage title="Admin" description="For everyone on this server. Kept on the server." testID="settings-admin-page">
      <MenuGroup items={adminItems(!!me?.scraper)} wide={wide} testID="admin-menu" />
    </SettingsPage>
  );
}
