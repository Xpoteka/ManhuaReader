/** Settings are hairline Cards, one per subject: rows split by hairlines, the control at the right or below. */
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Card } from '@/shared/ui/molecules/card';
import { Text } from '@/shared/ui/atoms/text';

export function SettingsCard({ title, description, children, testID }: { title: string; description?: string; children: ReactNode; testID?: string }) {
  return (
    <Card testID={testID} className="gap-2 py-4">
      <View className="gap-0.5 pb-1">
        <Text variant="subheading" role="heading" aria-level={2}>
          {title}
        </Text>
        {description ? <Text variant="muted">{description}</Text> : null}
      </View>
      <View>{children}</View>
    </Card>
  );
}

/** One setting. `below` puts the control under the words (Segmented controls); otherwise it sits at the right. */
export function SettingRow({
  title,
  description,
  children,
  below,
  last,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  below?: boolean;
  last?: boolean;
}) {
  return (
    <View className={cn('gap-3 py-3', below ? '' : 'flex-row items-center', !last && 'border-b-hairline border-border')}>
      <View className={cn('gap-0.5', !below && 'min-w-0 flex-1')}>
        <Text variant="ui-strong">{title}</Text>
        {description ? (
          <Text variant="caption" className="text-muted-foreground">
            {description}
          </Text>
        ) : null}
      </View>
      {children ? <View className="flex-row flex-wrap items-center gap-2">{children}</View> : null}
    </View>
  );
}
