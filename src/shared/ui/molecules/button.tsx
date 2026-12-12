import { cva, type VariantProps } from 'class-variance-authority';
import { Platform, Pressable } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { Text, TextClassContext } from '@/shared/ui/atoms/text';

const buttonVariants = cva(
  cn(
    'group shrink-0 flex-row items-center justify-center gap-2 rounded-md border-rule active:translate-x-px active:translate-y-px',
    Platform.select({ web: 'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none' }),
  ),
  {
    variants: {
      variant: {
        default: cn('border-primary bg-primary active:opacity-85', Platform.select({ web: 'hover:opacity-90' })),
        read: cn('border-seal bg-seal active:opacity-85', Platform.select({ web: 'hover:opacity-90' })),
        destructive: cn('border-destructive bg-destructive active:opacity-85', Platform.select({ web: 'hover:opacity-90' })),
        outline: cn('border-keyline bg-background active:bg-accent', Platform.select({ web: 'hover:bg-accent' })),
        secondary: cn('border-secondary bg-secondary active:opacity-85', Platform.select({ web: 'hover:opacity-90' })),
        ghost: cn('border-transparent active:bg-accent', Platform.select({ web: 'hover:bg-accent' })),
        link: 'h-auto border-0 px-0 active:translate-x-0 active:translate-y-0',
      },
      size: {
        default: 'h-10 px-4',
        sm: 'h-8 gap-1.5 px-3',
        lg: 'h-12 px-6',
        icon: 'h-10 w-10 px-0',
      },
    },
    // A link sits on the text's edge, whatever its size.
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0' }],
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

const buttonTextVariants = cva(cn('font-strong text-sm leading-5', Platform.select({ web: 'pointer-events-none' })), {
  variants: {
    variant: {
      default: 'text-primary-foreground',
      read: 'text-seal-foreground',
      destructive: 'text-destructive-foreground',
      outline: 'text-foreground',
      secondary: 'text-secondary-foreground',
      ghost: 'text-foreground',
      link: 'text-foreground underline',
    },
    size: { default: '', sm: '', lg: 'text-base leading-[22px]', icon: '' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

const loaderColour: Record<string, string> = {
  default: 'bg-primary-foreground',
  read: 'bg-seal-foreground',
  destructive: 'bg-destructive-foreground',
  secondary: 'bg-secondary-foreground',
};

type ButtonVariants = VariantProps<typeof buttonVariants>;

type ButtonProps = React.ComponentProps<typeof Pressable> &
  ButtonVariants & {
    className?: string;
    /** Shorthand: a label, with an optional icon before it and the Loader while busy. */
    title?: string;
    icon?: IconName;
    busy?: boolean;
  };

export function Button({ className, variant, size, title, icon, busy, disabled, children, ...props }: ButtonProps) {
  const textClass = buttonTextVariants({ variant, size });
  const iconSize = size === 'lg' || size === 'icon' ? 20 : 16;
  return (
    <TextClassContext.Provider value={textClass}>
      <Pressable
        className={cn((disabled || busy) && 'opacity-45', buttonVariants({ variant, size }), className)}
        role="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
        disabled={disabled || busy}
        {...props}>
        {title !== undefined ? (
          <>
            {busy ? (
              <Loader className={loaderColour[variant ?? 'default'] ?? 'bg-foreground'} />
            ) : icon ? (
              <Icon name={icon} size={iconSize} className={textClass} />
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

/** A rounded square with just an icon. `label` is read by screen readers and shown as a tooltip on the web. */
export function IconButton({
  icon,
  label,
  className,
  iconClassName,
  variant = 'ghost',
  size = 'icon',
  iconSize = 20,
  ...props
}: Omit<ButtonProps, 'title' | 'icon' | 'children'> & { icon: IconName; label: string; iconClassName?: string; iconSize?: number }) {
  return (
    <Button variant={variant} size={size} className={className} accessibilityLabel={label} hitSlop={6} {...props}>
      <Icon name={icon} size={iconSize} className={cn(buttonTextVariants({ variant }), iconClassName)} />
    </Button>
  );
}

export { buttonTextVariants, buttonVariants };
export type { ButtonProps };
