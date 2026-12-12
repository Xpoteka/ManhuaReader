import * as Slot from '@rn-primitives/slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { createContext, useContext } from 'react';
import { Platform, Text as RNText, type Role } from 'react-native';

import { cn } from '@/shared/lib/utils';

/**
 * The type scale of Ink & Seal. This is the only place sizes and faces are set: each weight is its own
 * font family (React Native does not pick a file from font-bold). Numerals under 24px take a sans
 * variant, and the display variants keep the face's tall line height (Android clips what rises above it).
 */
const textVariants = cva(cn('text-foreground', Platform.select({ web: 'select-text' })), {
  variants: {
    variant: {
      display: 'font-display text-[56px] leading-[80px]',
      'title-xl': 'font-display text-4xl leading-[52px]',
      title: 'font-display text-[28px] leading-10',
      heading: 'font-heading text-xl leading-[26px]',
      subheading: 'font-strong text-base leading-[22px]',
      body: 'font-body text-base leading-[26px]',
      ui: 'font-sans text-sm leading-5',
      'ui-strong': 'font-strong text-sm leading-5',
      muted: 'font-sans text-sm leading-5 text-muted-foreground',
      caption: 'font-sans text-xs leading-4',
      'caption-strong': 'font-strong text-xs leading-4',
      stamp: 'font-heading text-[13px] leading-[18px]',
      nombre: 'font-strong text-[11px] leading-[14px] tabular-nums',
    },
  },
  defaultVariants: { variant: 'body' },
});

type TextVariantProps = VariantProps<typeof textVariants>;
export type TextVariant = NonNullable<TextVariantProps['variant']>;

const ROLE: Partial<Record<TextVariant, Role>> = { display: 'heading', 'title-xl': 'heading', title: 'heading', heading: 'heading' };
const ARIA_LEVEL: Partial<Record<TextVariant, string>> = { display: '1', 'title-xl': '1', title: '1', heading: '2' };

/** Classes a parent (a Button, a Badge) passes down to the Text inside it. */
export const TextClassContext = createContext<string | undefined>(undefined);

export function Text({
  className,
  asChild = false,
  variant,
  ...props
}: React.ComponentProps<typeof RNText> & TextVariantProps & { asChild?: boolean }) {
  const textClass = useContext(TextClassContext);
  const Component = asChild ? Slot.Text : RNText;
  // Body by default; a parent's classes (a Button's label) come next, and an explicit variant wins over them.
  return (
    <Component
      className={cn(textVariants({ variant: 'body' }), textClass, variant && textVariants({ variant }), className)}
      role={variant ? ROLE[variant] : undefined}
      aria-level={variant ? ARIA_LEVEL[variant] : undefined}
      {...props}
    />
  );
}
