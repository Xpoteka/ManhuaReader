import { useState, type ComponentRef, type Ref } from 'react';
import { Platform, TextInput, View, type TextInputProps } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';

type InputProps = TextInputProps & {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  className?: string;
  icon?: IconName;
  containerClassName?: string;
  /** A caption-strong label above the field. Only search may rely on its placeholder. */
  label?: string;
  /** One line under the field that says what to do; turns the edge destructive. */
  error?: string;
};

/** A 44px text field: `input` edge at rest, `ring` at twice the width on focus. */
export function Input({ className, icon, containerClassName, label, error, onFocus, onBlur, ...props }: InputProps) {
  const [focused, setFocused] = useState(false);
  const field = (
    <View className="relative w-full justify-center">
      <TextInput
        className={cn(
          'h-11 w-full min-w-0 rounded-md bg-card px-3 font-sans text-base text-foreground',
          focused ? 'border-heavy border-ring' : error ? 'border-rule border-destructive' : 'border-rule border-input',
          focused && 'px-[10.5px]',
          props.editable === false && 'opacity-45',
          Platform.select({ web: 'outline-none placeholder:text-muted-foreground', native: 'placeholder:text-muted-foreground' }),
          icon && (focused ? 'pl-[38.5px]' : 'pl-10'),
          className,
        )}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        aria-invalid={!!error}
        {...props}
      />
      {icon ? (
        <View pointerEvents="none" className="absolute left-3">
          <Icon name={icon} size={18} className="text-muted-foreground" />
        </View>
      ) : null}
    </View>
  );
  if (!label && !error) return containerClassName ? <View className={containerClassName}>{field}</View> : field;
  return (
    <View className={cn('w-full gap-1.5', containerClassName)}>
      {label ? <Text variant="caption-strong">{label}</Text> : null}
      {field}
      {error ? (
        <Text variant="caption" className="text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
