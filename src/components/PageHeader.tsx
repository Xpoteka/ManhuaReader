/** The large title at the top of each main screen, with room for actions on the right. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/lib/utils';

import { Text } from './ui/text';

export function PageHeader({
  title,
  description,
  right,
  children,
  className,
  testID,
}: {
  title: string;
  description?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
  className?: string;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View className={cn('gap-4 pb-4', className)} style={{ paddingTop: insets.top + 20 }}>
      <View className="flex-row flex-wrap items-end gap-3">
        <View className="min-w-0 flex-1 gap-1" style={{ minWidth: 180 }}>
          <Text variant="h2" testID={testID} className="text-[28px]">
            {title}
          </Text>
          {typeof description === 'string' ? <Text className="text-sm text-muted-foreground">{description}</Text> : description}
        </View>
        {right ? <View className="flex-row items-center gap-2">{right}</View> : null}
      </View>
      {children}
    </View>
  );
}
