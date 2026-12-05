/** Small shadcn-style pieces: Separator, Skeleton, Progress, Label. */
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/utils';

import { Text } from './text';

export function Separator({ className, vertical, ...props }: ViewProps & { className?: string; vertical?: boolean }) {
  return <View role="separator" className={cn('shrink-0 bg-border', vertical ? 'h-full w-px' : 'h-px w-full', className)} {...props} />;
}

export function Skeleton({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('animate-pulse rounded-md bg-muted', className)} {...props} />;
}

/** A thin bar, 0 to 1. */
export function Progress({ value, className, indicatorClassName }: { value: number; className?: string; indicatorClassName?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}>
      <View className={cn('h-full rounded-full bg-primary', indicatorClassName)} style={{ width: `${pct}%` }} />
    </View>
  );
}

export function Label({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text className={cn('text-sm font-medium text-foreground', className)} {...props} />;
}
