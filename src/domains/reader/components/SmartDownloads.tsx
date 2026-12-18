/** "Smart downloads" in On this device: off, or how many series of My library save their unread chapters by themselves. */
import { View } from 'react-native';

import { SMART_COUNTS } from '../model/smartDownloads';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import { t, tn } from '@/shared/i18n/i18n';

/** The line under the title: what it does now. */
export function smartLine(count: number): string {
  return count > 0
    ? tn('On Wi-Fi, every unread chapter of the {n} series you read last is saved.', count)
    : t('Save every unread chapter of the series you read last, on Wi-Fi.');
}

export function SmartDownloads({ value, onChange }: { value: number; onChange: (count: number) => void }) {
  return (
    <View className="gap-2 pt-2" testID="smart-downloads">
      <View className="gap-0.5">
        <Text variant="ui-strong">{t('Smart downloads')}</Text>
        <Text variant="caption" className="text-muted-foreground">
          {smartLine(value)}
        </Text>
      </View>
      <Segmented
        size="sm"
        label={t('Series to save')}
        value={value}
        onChange={onChange}
        options={SMART_COUNTS.map((n) => ({ value: n, label: n ? String(n) : t('Off'), testID: `smart-${n}` }))}
      />
    </View>
  );
}
