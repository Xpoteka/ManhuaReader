import { cva, type VariantProps } from 'class-variance-authority';
import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Platform, Pressable } from 'react-native';

import { cn } from '@/lib/utils';

import { Icon } from './icon';
import { Text, TextClassContext } from './text';

const buttonVariants = cva(
  cn(
    'group shrink-0 flex-row items-center justify-center gap-2 rounded-lg',
    Platform.select({ web: 'outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none' }),
  ),
  {
    variants: {
      variant: {
        default: cn('bg-primary active:bg-primary/90 shadow-sm shadow-black/10', Platform.select({ web: 'hover:bg-primary/90' })),
        destructive: cn('bg-destructive active:bg-destructive/90', Platform.select({ web: 'hover:bg-destructive/90' })),
        outline: cn(
          'border border-border bg-background active:bg-accent dark:bg-input/30 dark:active:bg-input/50',
          Platform.select({ web: 'hover:bg-accent dark:hover:bg-input/50' }),
        ),
        secondary: cn('bg-secondary active:bg-secondary/80', Platform.select({ web: 'hover:bg-secondary/80' })),
        ghost: cn('active:bg-accent dark:active:bg-accent/50', Platform.select({ web: 'hover:bg-accent dark:hover:bg-accent/50' })),
        link: '',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-9 gap-1.5 rounded-md px-3',
        lg: 'h-12 rounded-xl px-6',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

const buttonTextVariants = cva(cn('text-sm font-semibold text-foreground', Platform.select({ web: 'pointer-events-none transition-colors' })), {
  variants: {
    variant: {
      default: 'text-primary-foreground',
      destructive: 'text-white',
      outline: cn('group-active:text-accent-foreground', Platform.select({ web: 'group-hover:text-accent-foreground' })),
      secondary: 'text-secondary-foreground',
      ghost: 'group-active:text-accent-foreground',
      link: cn('text-primary group-active:underline', Platform.select({ web: 'underline-offset-4 hover:underline group-hover:underline' })),
    },
    size: { default: '', sm: '', lg: 'text-base', icon: '' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

type ButtonVariants = VariantProps<typeof buttonVariants>;

type ButtonProps = React.ComponentProps<typeof Pressable> &
  ButtonVariants & {
    className?: string;
    /** Shorthand: a label, with an optional icon before it and a spinner while busy. */
    title?: string;
    icon?: LucideIcon;
    busy?: boolean;
  };

export function Button({ className, variant, size, title, icon, busy, disabled, children, ...props }: ButtonProps) {
  const textClass = buttonTextVariants({ variant, size });
  return (
    <TextClassContext.Provider value={textClass}>
      <Pressable
        className={cn((disabled || busy) && 'opacity-50', buttonVariants({ variant, size }), className)}
        role="button"
        accessibilityLabel={title}
        disabled={disabled || busy}
        {...props}>
        {title !== undefined ? (
          <>
            {busy ? (
              <ActivityIndicator size="small" className={textClass} />
            ) : icon ? (
              <Icon as={icon} size={size === 'lg' ? 20 : 16} className={textClass} />
            ) : null}
            <Text>{title}</Text>
          </>
        ) : (
          (children as React.ReactNode)
        )}
      </Pressable>
    </TextClassContext.Provider>
  );
}

/** A square button with just an icon. `label` is read by screen readers and shown as a tooltip on the web. */
export function IconButton({
  icon,
  label,
  className,
  iconClassName,
  variant = 'ghost',
  size = 'icon',
  iconSize = 20,
  ...props
}: Omit<ButtonProps, 'title' | 'icon' | 'children'> & { icon: LucideIcon; label: string; iconClassName?: string; iconSize?: number }) {
  return (
    <Button variant={variant} size={size} className={cn('rounded-full', className)} accessibilityLabel={label} hitSlop={6} {...props}>
      <Icon as={icon} size={iconSize} className={cn(buttonTextVariants({ variant }), iconClassName)} />
    </Button>
  );
}

export { buttonTextVariants, buttonVariants };
export type { ButtonProps };
