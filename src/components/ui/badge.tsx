import { cva, type VariantProps } from 'class-variance-authority';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/utils';

import { Text, TextClassContext } from './text';

const badgeVariants = cva('flex-row items-center justify-center gap-1 self-start overflow-hidden rounded-full border px-2 py-0.5', {
  variants: {
    variant: {
      default: 'border-transparent bg-primary',
      secondary: 'border-transparent bg-secondary',
      destructive: 'border-transparent bg-destructive',
      success: 'border-transparent bg-success',
      outline: 'border-border',
      glass: 'border-white/10 bg-black/60',
    },
  },
  defaultVariants: { variant: 'default' },
});

const badgeTextVariants = cva('text-xs font-semibold', {
  variants: {
    variant: {
      default: 'text-primary-foreground',
      secondary: 'text-secondary-foreground',
      destructive: 'text-white',
      success: 'text-success-foreground',
      outline: 'text-foreground',
      glass: 'text-white',
    },
  },
  defaultVariants: { variant: 'default' },
});

type BadgeProps = ViewProps & VariantProps<typeof badgeVariants> & { className?: string; label?: string | number };

export function Badge({ className, variant, label, children, ...props }: BadgeProps) {
  return (
    <TextClassContext.Provider value={badgeTextVariants({ variant })}>
      <View className={cn(badgeVariants({ variant }), className)} {...props}>
        {label !== undefined ? <Text>{label}</Text> : children}
      </View>
    </TextClassContext.Provider>
  );
}
