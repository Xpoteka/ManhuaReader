import { LanguageSettings } from '@/domains/settings/components/LanguageSettings';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { t } from '@/shared/i18n/i18n';

export default function LanguagePage() {
  return (
    <SettingsPage title={t('Language')} testID="settings-language-page">
      <LanguageSettings />
    </SettingsPage>
  );
}
