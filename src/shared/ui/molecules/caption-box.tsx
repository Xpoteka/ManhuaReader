import { View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Text } from '@/shared/ui/atoms/text';

/** A small box of solid ink with a few words: the narration box of a page, used as a group heading. */
export function CaptionBox({ children, onart, className }: { children: React.ReactNode; onart?: boolean; className?: string }) {
  return (
    <View className={cn('self-start rounded-sm px-2 py-0.5', onart ? 'bg-black' : 'bg-primary', className)}>
      <Text variant="caption-strong" numberOfLines={1} className={onart ? 'text-white' : 'text-primary-foreground'}>
        {children}
      </Text>
    </View>
  );
}
