import { AccountSettings } from '@/components/AccountSettings';
import { DevicesSettings, TwoFactorSettings } from '@/components/SecuritySettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function AccountPage() {
  return (
    <SettingsPage title={t('Account')} description={t('Your reading progress and your library are kept on the server, your own.')} testID="settings-account-page">
      <AccountSettings />
      <TwoFactorSettings />
      <DevicesSettings />
    </SettingsPage>
  );
}
