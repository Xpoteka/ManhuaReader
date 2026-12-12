/** Settings: the menu on phones; on wide screens (menu at the left) the Account page. */
import { Redirect, useLocalSearchParams } from 'expo-router';

import { SettingsMenu, useWideSettings } from '@/domains/settings/components/SettingsNav';

import AccountPage from './account';

export default function SettingsIndex() {
  const wide = useWideSettings();
  // back from a list site's sign-in page in the browser: /settings?list=anilist&linked=1 (servers before 1.1.0)
  const params = useLocalSearchParams<{ list?: string; linked?: string }>();
  if (params.list) return <Redirect href={{ pathname: '/settings/lists', params: { list: params.list, linked: params.linked ?? '' } }} />;
  return wide ? <AccountPage /> : <SettingsMenu wide={false} />;
}
