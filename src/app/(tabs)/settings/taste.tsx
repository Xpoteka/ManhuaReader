/** Settings › Your taste (1.44.0): what Discover goes by for this reader, and which series and books say so. */
import { MenuGroup, SettingsPage, useWideSettings } from '@/domains/settings/components/SettingsNav';
import { TasteView } from '@/domains/taste/components/Taste';
import { leadLine } from '@/domains/taste/model/taste';
import { useApi } from '@/shared/api/useApi';
import { t } from '@/shared/i18n/i18n';
import { useMe } from '@/shared/session/me';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';

export default function TastePage() {
  const wide = useWideSettings();
  const { adultKey } = useMe();
  const { data, error, reload } = useApi(`taste-${adultKey}`, (c) => c.taste());
  return (
    <SettingsPage title={t('Your taste')} description={data ? leadLine(data) : undefined} testID="settings-taste-page">
      {data ? (
        <>
          <TasteView taste={data} />
          <MenuGroup
            wide={wide}
            items={[
              { key: 'taste-privacy', href: '/settings/privacy', label: t('What else is kept'), line: t('Your account, sign-ins and lists'), icon: 'lock' },
            ]}
          />
        </>
      ) : error ? (
        <ErrorView title={t('Your taste did not load')} message={error} onRetry={() => void reload()} />
      ) : (
        <Loading label={t('Looking at what you read')} />
      )}
    </SettingsPage>
  );
}
