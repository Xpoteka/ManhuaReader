import { View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Text } from './text';
import { tn } from '@/shared/i18n/i18n';

const SIZES = {
  sm: { box: 'h-5 min-w-5 px-[5px]', text: 'text-[10px] leading-[14px]' },
  default: { box: 'h-[26px] min-w-[26px] px-1.5', text: '' },
  lg: { box: 'h-10 min-w-10 px-2.5', text: 'text-lg leading-6' },
} as const;

/** The unread count, stamped in seal red, tilted and ringed in the colour of the ground beneath
 * (pass `border-card` and the like in className when that is not the page). Caps at 999+. */
export function Stamp({
  count,
  size = 'default',
  className,
  label,
  testID,
}: {
  count: number;
  size?: keyof typeof SIZES;
  className?: string;
  label?: string;
  testID?: string;
}) {
  const s = SIZES[size];
  return (
    <View
      testID={testID}
      accessibilityLabel={label ?? tn('{n} unread', count)}
      className={cn('-rotate-6 items-center justify-center rounded-full border-2 border-background bg-seal', s.box, className)}>
      <Text variant="stamp" className={cn('text-seal-foreground', s.text)}>
        {count > 999 ? '999+' : count}
      </Text>
    </View>
  );
}

/** The 8px dot that marks a single unread chapter. */
export function UnreadDot({ className }: { className?: string }) {
  return <View className={cn('h-2 w-2 shrink-0 rounded-full bg-seal', className)} />;
}
