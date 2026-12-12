import { cva, type VariantProps } from 'class-variance-authority';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Text, TextClassContext } from './text';

/** A small rounded label for one fact (type, status, a tag, a role). Counts are Stamps; headings are CaptionBoxes. */
const badgeVariants = cva('h-[22px] flex-row items-center gap-1 self-start overflow-hidden rounded-sm border px-1.5', {
  variants: {
    variant: {
      outline: 'border-input',
      wash: 'border-muted bg-muted',
      solid: 'border-primary bg-primary',
      success: 'border-success',
      destructive: 'border-destructive',
      onart: 'border-transparent bg-black/75',
      adult: 'h-5 border-foreground bg-foreground px-[5px]',
    },
  },
  defaultVariants: { variant: 'outline' },
});

const badgeTextVariants = cva('font-strong text-xs leading-4', {
  variants: {
    variant: {
      outline: 'text-foreground',
      wash: 'text-foreground',
      solid: 'text-primary-foreground',
      success: 'text-success',
      destructive: 'text-destructive',
      onart: 'text-white',
      adult: 'font-heading text-[11px] text-background',
    },
  },
  defaultVariants: { variant: 'outline' },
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
