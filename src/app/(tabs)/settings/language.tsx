import { LanguageSettings } from '@/components/LanguageSettings';
import { SettingsPage } from '@/components/SettingsNav';
import { t } from '@/lib/i18n';

export default function LanguagePage() {
  return (
    <SettingsPage title={t('Language')} testID="settings-language-page">
      <LanguageSettings />
    </SettingsPage>
  );
}
