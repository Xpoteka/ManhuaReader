/** Small pieces: Separator, Skeleton, Progress, Label. */
import { View, type ViewProps } from 'react-native';

import { useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { Text } from './text';
import { DotRow, Tone } from './tone';

export function Separator({ className, vertical, ...props }: ViewProps & { className?: string; vertical?: boolean }) {
  return <View role="separator" className={cn('shrink-0 bg-border', vertical ? 'h-full w-px' : 'h-px w-full', className)} {...props} />;
}

/** A block of tone standing in for content that is loading. Shape it like what it stands for. No pulse. */
export function Skeleton({ className, ...props }: ViewProps & { className?: string }) {
  const c = useColors();
  return (
    <View className={cn('relative overflow-hidden rounded-sm bg-muted', className)} {...props}>
      <Tone level={1} color={c.tone} radius={0.9} />
    </View>
  );
}

/**
 * Reading progress, 0 to 1: a seal bar with round ends on a dotted track. 6px by default, `thin` (4px) in rows
 * and cards, `onart` a 4px pill on a darkened track inside the bottom edge of a cover.
 */
export function Progress({
  value,
  variant = 'default',
  className,
  testID,
}: {
  value: number;
  variant?: 'default' | 'thin' | 'onart';
  className?: string;
  testID?: string;
}) {
  const c = useColors();
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const onart = variant === 'onart';
  return (
    <View
      testID={testID}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn(
        'relative w-full',
        variant === 'default' ? 'h-1.5' : 'h-1',
        onart && 'absolute inset-x-2 bottom-2 w-auto overflow-hidden rounded-full bg-black/60',
        className,
      )}>
      {onart ? null : variant === 'thin' ? <DotRow color={c.toneStrong} cell={4} radius={0.8} /> : <DotRow color={c.toneStrong} />}
      {pct > 0 ? <View className="h-full rounded-full bg-seal" style={{ width: `${pct}%` }} /> : null}
    </View>
  );
}

export function Label({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text variant="caption-strong" className={className} {...props} />;
}
