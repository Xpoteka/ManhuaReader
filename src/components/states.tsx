/** Loading, error and empty states. */
import type { LucideIcon } from 'lucide-react-native';
import { CircleAlert, RefreshCw } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

export function Loading({ label }: { label?: string }) {
  const c = useColors();
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
      <ActivityIndicator size="large" color={c.accent} />
      {label ? <Text variant="muted">{label}</Text> : null}
    </View>
  );
}

export function ErrorView({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) {
  return (
    <View className="flex-1 items-center justify-center bg-background p-6">
      <View className="items-center gap-4 rounded-2xl border border-border bg-card p-8" style={{ maxWidth: 440 }}>
        <View className="h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
          <Icon as={CircleAlert} size={24} className="text-destructive" />
        </View>
        <Text className="text-center">{message}</Text>
        {onRetry ? <Button title="Try again" icon={RefreshCw} onPress={onRetry} /> : null}
        {children}
      </View>
    </View>
  );
}

export function Empty({
  icon,
  title,
  text,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <View className={cn('items-center justify-center px-6 py-16', className)}>
      <View className="items-center gap-3 rounded-2xl border border-dashed border-border px-8 py-10" style={{ maxWidth: 460, width: '100%' }}>
        <View className="h-14 w-14 items-center justify-center rounded-2xl bg-muted">
          <Icon as={icon} size={26} className="text-muted-foreground" />
        </View>
        <Text variant="h4" className="text-center">
          {title}
        </Text>
        {text ? <Text className="text-center text-sm text-muted-foreground">{text}</Text> : null}
        {children ? <View className="mt-2 items-center gap-2">{children}</View> : null}
      </View>
    </View>
  );
}
