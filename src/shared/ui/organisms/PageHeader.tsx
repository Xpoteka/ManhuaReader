/** The title at the top of each main screen in `title`, one line under it, room for actions on the right. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/shared/lib/utils';

import { Text } from '@/shared/ui/atoms/text';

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
    <View className={cn('gap-4 pb-4', className)} style={{ paddingTop: insets.top + 24 }}>
      <View className="flex-row flex-wrap items-center gap-3">
        <View className="min-w-0 flex-1" style={{ minWidth: 200 }}>
          <Text variant="title" testID={testID}>
            {title}
          </Text>
          {typeof description === 'string' ? (
            <Text variant="muted" testID={testID ? `${testID}-line` : undefined}>
              {description}
            </Text>
          ) : (
            description
          )}
        </View>
        {right ? <View className="flex-row items-center gap-2">{right}</View> : null}
      </View>
      {children}
    </View>
  );
}

/** A section heading in `heading`, with an optional link or note at the right. */
export function SectionTitle({ title, right, className }: { title: string; right?: ReactNode; className?: string }) {
  return (
    <View className={cn('flex-row items-center justify-between gap-3', className)}>
      <Text variant="heading">{title}</Text>
      {typeof right === 'string' ? <Text variant="caption" className="text-muted-foreground">{right}</Text> : right}
    </View>
  );
}
