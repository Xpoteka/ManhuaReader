import { AccountSettings } from '@/components/AccountSettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AccountPage() {
  return (
    <SettingsPage title="Account" description="Your reading progress and your library are kept on the server, your own." testID="settings-account-page">
      <AccountSettings />
    </SettingsPage>
  );
}
