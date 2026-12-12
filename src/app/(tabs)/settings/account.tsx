import { AccountSettings } from '@/domains/account/components/AccountSettings';
import { DevicesSettings, TwoFactorSettings } from '@/domains/account/components/SecuritySettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function AccountPage() {
  return (
    <SettingsPage title={t('Account')} description={t('Your reading progress and your library are kept on the server, your own.')} testID="settings-account-page">
      <AccountSettings />
      <TwoFactorSettings />
      <DevicesSettings />
    </SettingsPage>
  );
}
