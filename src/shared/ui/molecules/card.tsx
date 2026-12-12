import { View, type ViewProps } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Text, TextClassContext } from '@/shared/ui/atoms/text';

/** A sheet laid on the page: a hairline edge for a settings group, `ruled` (keyline) for anything to answer. No shadow. */
export function Card({ className, ruled, ...props }: ViewProps & { className?: string; ruled?: boolean }) {
  return (
    <TextClassContext.Provider value="text-card-foreground">
      <View
        className={cn('gap-4 rounded-lg bg-card p-5', ruled ? 'border-rule border-keyline' : 'border border-border', className)}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

export function CardHeader({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('gap-0.5', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text variant="subheading" role="heading" aria-level={2} className={className} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text variant="muted" className={className} {...props} />;
}

export function CardContent({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('gap-3', className)} {...props} />;
}

export function CardFooter({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('flex-row flex-wrap items-center justify-end gap-2', className)} {...props} />;
}
