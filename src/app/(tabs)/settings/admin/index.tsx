/** Admin: everything only admins set up, each on its own page. */
import { Redirect } from 'expo-router';

import { View } from 'react-native';

import { adminItems, MenuGroup, SettingsPage, useWideSettings } from '@/domains/settings/components/SettingsNav';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { t } from '@/shared/i18n/i18n';

export default function AdminPage() {
  const wide = useWideSettings();
  const { me } = useMe();
  const { account } = useSession();
  if ((me?.role ?? account?.role) !== 'admin') return <Redirect href="/settings" />;
  return (
    <SettingsPage title={t('Admin')} description={t('For everyone on this server. Kept on the server.')} testID="settings-admin-page">
      {me && me.admin_here === false ? (
        <View testID="admin-away" className="flex-row items-start gap-2.5 rounded-md border-rule border-destructive bg-card p-3">
          <Icon name="lock" size={16} className="mt-0.5 text-destructive" />
          <Text variant="ui" className="flex-1">{t('You are on the internet, not the home network. Admin pages need two-step sign-in here: turn it on in Settings › Account on this device (other devices sign in again with a code). Or use them at home.')}</Text>
        </View>
      ) : null}
      <MenuGroup items={adminItems(!!me?.scraper, !!me?.chaptarr)} wide={wide} testID="admin-menu" />
    </SettingsPage>
  );
}
