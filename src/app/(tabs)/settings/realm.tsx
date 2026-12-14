/** The cultivation realm (1.31.0): the easter egg behind seven taps on the app's version in About. */
import { RealmView } from '@/domains/account/components/Realm';
import { useBreakthrough } from '@/domains/account/hooks/breakthrough';
import { realmOf } from '@/domains/account/model/realm';
import { SettingsPage } from '@/domains/settings/components/SettingsNav';
import { useApi } from '@/shared/api/useApi';
import { ErrorView, Loading } from '@/shared/ui/organisms/states';
import { t } from '@/shared/i18n/i18n';

export default function RealmPage() {
  const { data, error, reload } = useApi('me/stats', (c) => c.readingStats());
  const celebrate = useBreakthrough(data ? realmOf(data.chapters_read).index : null);
  return (
    <SettingsPage title={t('Your cultivation realm')} back="/settings/about" testID="settings-realm-page">
      {data ? (
        <RealmView stats={data} celebrate={celebrate} />
      ) : error ? (
        <ErrorView title={t('Your realm is hidden in the mist')} message={error} onRetry={() => void reload()} />
      ) : (
        <Loading label={t('Reading your meridians')} />
      )}
    </SettingsPage>
  );
}
