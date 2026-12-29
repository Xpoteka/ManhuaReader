/** One choice of a few, as joined cells in a ruled box (Segmented), and filters that combine (FilterChip). */
import { Platform, Pressable, View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';

export type SegmentOption<T extends string | number> = { value: T; label: string; icon?: IconName; testID?: string };

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  className,
  size = 'default',
  label,
}: {
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  size?: 'default' | 'sm';
  label?: string;
}) {
  return (
    <View
      role="tablist"
      accessibilityLabel={label}
      className={cn('flex-row self-start overflow-hidden rounded-md border-rule border-keyline bg-background', className)}>
      {options.map((o, i) => {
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
              'flex-row items-center justify-center gap-1.5',
              size === 'sm' ? 'h-[27px] px-2.5' : 'h-[33px] px-3',
              i > 0 && 'border-l-rule border-keyline',
              active ? 'bg-primary' : 'active:bg-accent',
              // (the chosen one keeps its fill under the keyboard's focus: its words are in the page's colour)
              Platform.select({
                web: cn('outline-none', active ? 'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-seal' : 'hover:bg-accent focus-visible:bg-accent'),
              }),
            )}>
            {o.icon ? <Icon name={o.icon} size={14} className={active ? 'text-primary-foreground' : 'text-foreground'} /> : null}
            <Text className={cn('font-strong text-[13px] leading-[18px]', active ? 'text-primary-foreground' : 'text-foreground')}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A rounded toggle for one filter, filled in ink with a tick when it is on. */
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
  icon?: IconName;
  testID?: string;
}) {
  const shown = active ? 'check' : icon;
  return (
    <Pressable
      testID={testID}
      role="checkbox"
      aria-checked={!!active}
      accessibilityState={{ checked: !!active }}
      onPress={onPress}
      className={cn(
        'h-9 flex-row items-center gap-1.5 rounded-md border-rule px-3',
        active ? 'border-primary bg-primary' : 'border-keyline bg-background active:bg-accent',
        Platform.select({ web: cn('outline-none focus-visible:ring-2 focus-visible:ring-ring', !active && 'hover:bg-accent') }),
      )}>
      {shown ? <Icon name={shown} size={14} className={active ? 'text-primary-foreground' : 'text-foreground'} /> : null}
      <Text className={cn('font-strong text-[13px] leading-[18px]', active ? 'text-primary-foreground' : 'text-foreground')}>{label}</Text>
    </Pressable>
  );
}
