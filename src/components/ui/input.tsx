import type { LucideIcon } from 'lucide-react-native';
import { Platform, TextInput, View, type TextInputProps } from 'react-native';

import { cn } from '@/lib/utils';

import { Icon } from './icon';

type InputProps = TextInputProps & { className?: string; icon?: LucideIcon; containerClassName?: string };

export function Input({ className, icon, containerClassName, ...props }: InputProps) {
  const field = (
    <TextInput
      className={cn(
        'h-11 w-full min-w-0 flex-row items-center rounded-lg border border-input bg-background px-3 text-base text-foreground shadow-sm shadow-black/5 dark:bg-input/30',
        props.editable === false && 'opacity-50',
        Platform.select({
          web: 'outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40',
          native: 'placeholder:text-muted-foreground/60',
        }),
        icon && 'pl-10',
        className,
      )}
      {...props}
    />
  );
  if (!icon) return field;
  return (
    <View className={cn('relative w-full justify-center', containerClassName)}>
      {field}
      <View pointerEvents="none" className="absolute left-3">
        <Icon as={icon} size={18} className="text-muted-foreground" />
      </View>
    </View>
  );
}
