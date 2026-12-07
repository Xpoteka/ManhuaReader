import { AccountSettings } from '@/components/AccountSettings';
import { DevicesSettings, TwoFactorSettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';

export default function AccountPage() {
  return (
    <SettingsPage title="Account" description="Your reading progress and your library are kept on the server, your own." testID="settings-account-page">
      <AccountSettings />
      <TwoFactorSettings />
      <DevicesSettings />
    </SettingsPage>
  );
}
