import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/utils';

import { Text, TextClassContext } from './text';

export function Card({ className, ...props }: ViewProps & { className?: string }) {
  return (
    <TextClassContext.Provider value="text-card-foreground">
      <View className={cn('gap-4 rounded-xl border border-border bg-card py-5 shadow-sm shadow-black/5', className)} {...props} />
    </TextClassContext.Provider>
  );
}

export function CardHeader({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('gap-1 px-5', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text role="heading" aria-level={3} className={cn('text-base font-semibold leading-none', className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentProps<typeof Text>) {
  return <Text className={cn('text-sm text-muted-foreground', className)} {...props} />;
}

export function CardContent({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('px-5', className)} {...props} />;
}

export function CardFooter({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('flex-row items-center px-5', className)} {...props} />;
}
