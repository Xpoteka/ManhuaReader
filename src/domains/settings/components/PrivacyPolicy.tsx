/** Settings › Privacy (1.35.0): what ManhuaReader keeps and sends, one card per subject (model/privacy.ts). */
import { View } from 'react-native';

import { PRIVACY_LEAD, PRIVACY_SECTIONS } from '../model/privacy';
import { SettingsCard } from './SettingsCard';
import { t } from '@/shared/i18n/i18n';
import { Text } from '@/shared/ui/atoms/text';

export function PrivacyPolicy() {
  return (
    <View className="gap-6" testID="privacy-policy">
      <Text variant="body">{t(PRIVACY_LEAD)}</Text>
      {PRIVACY_SECTIONS.map((s) => (
        <SettingsCard key={s.key} title={t(s.title)} testID={`privacy-${s.key}`}>
          <View className="gap-3 pt-1">
            {s.points.map((p) => (
              <View key={p} className="flex-row gap-2.5">
                <Text variant="body" className="text-muted-foreground" aria-hidden>
                  ·
                </Text>
                <Text variant="body" className="min-w-0 flex-1">
                  {t(p)}
                </Text>
              </View>
            ))}
          </View>
        </SettingsCard>
      ))}
    </View>
  );
}
