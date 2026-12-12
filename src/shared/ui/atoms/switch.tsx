import { Platform, Pressable, View } from 'react-native';

import { cn } from '@/shared/lib/utils';

/** An on or off setting: a ruled pill with a round knob, filled in ink when on. The same on every platform. */
export function Switch({
  value,
  onValueChange,
  label,
  disabled,
  testID,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      role="switch"
      accessibilityLabel={label}
      aria-checked={value}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
      className={cn(
        'h-[26px] w-[46px] shrink-0 justify-center rounded-full border-rule px-[1px]',
        value ? 'border-primary bg-primary' : 'border-keyline bg-background',
        disabled && 'opacity-45',
        Platform.select({ web: 'outline-none focus-visible:ring-2 focus-visible:ring-ring' }),
      )}>
      <View
        className={cn('h-[18px] w-[18px] rounded-full', value ? 'bg-primary-foreground' : 'bg-foreground')}
        style={{ transform: [{ translateX: value ? 21 : 1 }] }}
      />
    </Pressable>
  );
}
