/** shadcn "Tabs" list look: a muted track with the chosen option raised. One choice of several. */
import type { LucideIcon } from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';

import { cn } from '@/lib/utils';

import { Icon } from './icon';
import { Text } from './text';

export type SegmentOption<T extends string | number> = { value: T; label: string; icon?: LucideIcon; testID?: string };

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  className,
  size = 'default',
}: {
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  size?: 'default' | 'sm';
}) {
  return (
    <View role="tablist" className={cn('flex-row items-center self-start rounded-lg bg-muted p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            role="tab"
            testID={o.testID}
            accessibilityState={{ selected: active }}
            aria-selected={active}
            onPress={() => onChange(o.value)}
            className={cn(
              'flex-row items-center justify-center gap-1.5 rounded-md',
              size === 'sm' ? 'h-7 px-2.5' : 'h-8 px-3',
              active ? 'bg-background shadow-sm shadow-black/10 dark:bg-input/60' : '',
              Platform.select({ web: cn('outline-none transition-all', !active && 'hover:bg-background/50') }),
            )}>
            {o.icon ? <Icon as={o.icon} size={14} className={active ? 'text-foreground' : 'text-muted-foreground'} /> : null}
            <Text className={cn('text-sm font-medium', active ? 'text-foreground' : 'text-muted-foreground')}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A rounded pill that toggles a filter on and off. */
export function FilterChip({
  label,
  active,
  onPress,
  icon,
  testID,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  icon?: LucideIcon;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      role="checkbox"
      aria-checked={!!active}
      accessibilityState={{ checked: !!active }}
      onPress={onPress}
      className={cn(
        'h-8 flex-row items-center gap-1.5 rounded-full border px-3',
        active ? 'border-primary/40 bg-primary/15' : 'border-border bg-background dark:bg-input/30',
        Platform.select({ web: cn('outline-none transition-colors', !active && 'hover:bg-accent') }),
      )}>
      {icon ? <Icon as={icon} size={14} className={active ? 'text-primary' : 'text-muted-foreground'} /> : null}
      <Text className={cn('text-sm font-medium', active ? 'text-primary' : 'text-foreground')}>{label}</Text>
    </Pressable>
  );
}
