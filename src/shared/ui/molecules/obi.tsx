import { Platform, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';

/**
 * The band that opens a page: a full-width strip in seal red ("Continue Chapter 2", "page 2 of 4").
 * Once per screen. `quiet` is the ink version when there is nothing left to read. `flush` drops the corners
 * where it runs off the screen or closes a panel.
 */
export function Obi({
  label,
  meta,
  icon,
  quiet,
  flush,
  onPress,
  onPressIn,
  className,
  style,
  testID,
}: {
  label: string;
  meta?: string;
  icon?: IconName;
  quiet?: boolean;
  flush?: boolean;
  onPress?: () => void;
  onPressIn?: () => void;
  className?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const fg = quiet ? 'text-primary-foreground' : 'text-seal-foreground';
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityLabel={meta ? `${label}, ${meta}` : label}
      onPress={onPress}
      onPressIn={onPressIn}
      style={style}
      className={cn(
        'min-h-14 w-full flex-row items-center gap-3 px-4 py-2 active:translate-y-px',
        quiet ? 'bg-primary' : 'bg-seal',
        flush ? 'rounded-none' : 'rounded-md',
        Platform.select({ web: 'outline-none focus-visible:opacity-90 hover:opacity-95' }),
        className,
      )}>
      <Icon name={icon ?? (quiet ? 'check-all' : 'play')} size={20} className={fg} />
      <View className="min-w-0 flex-1">
        <Text variant="subheading" numberOfLines={1} className={fg}>
          {label}
        </Text>
      </View>
      {meta ? (
        <Text variant="caption-strong" numberOfLines={1} className={fg}>
          {meta}
        </Text>
      ) : null}
    </Pressable>
  );
}
