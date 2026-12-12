/** Loading, error and empty states: a stock panel with a Symbol, a heading, one sentence and one action. */
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useColors, type Stock } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { Button } from '@/shared/ui/molecules/button';
import { Loader } from '@/shared/ui/atoms/loader';
import { MrSymbol, type SymbolName } from '@/shared/ui/atoms/symbol';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';
import { t } from '@/shared/i18n/i18n';

export function Loading({ label = t('Opening your library') }: { label?: string }) {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
      <Loader size="lg" label={label} />
      <Text variant="muted">{label}</Text>
    </View>
  );
}

const PANEL: Record<Stock, string> = {
  sakura: 'bg-stock-sakura',
  tamago: 'bg-stock-tamago',
  wakaba: 'bg-stock-wakaba',
  sora: 'bg-stock-sora',
};

/** The blank panel of an empty state: a stock in tone with one Symbol. */
export function SymbolPanel({ symbol, stock = 'sora', className }: { symbol: SymbolName; stock?: Stock; className?: string }) {
  const c = useColors();
  return (
    <View className={cn('h-28 w-[168px] items-center justify-center overflow-hidden rounded-lg border-rule border-keyline', PANEL[stock], className)}>
      <Tone level={1} color={c.text} style={{ opacity: 0.16 }} />
      <MrSymbol name={symbol} size={56} color={c.text} ground={c.stock[stock]} />
    </View>
  );
}

export function Empty({
  symbol = 'silence',
  stock,
  title,
  text,
  children,
  className,
  testID,
}: {
  symbol?: SymbolName;
  stock?: Stock;
  title: string;
  text?: string;
  children?: ReactNode;
  className?: string;
  testID?: string;
}) {
  return (
    <View testID={testID} className={cn('items-center justify-center gap-3 px-6 py-12', className)}>
      <SymbolPanel symbol={symbol} stock={stock} className="mb-2" />
      <Text variant="heading" className="text-center">
        {title}
      </Text>
      {text ? (
        <Text variant="muted" className="text-center" style={{ maxWidth: 300 }}>
          {text}
        </Text>
      ) : null}
      {children ? <View className="mt-2 items-center gap-3">{children}</View> : null}
    </View>
  );
}

/** Something failed: the vein on sakura, what happened, and what is safe. */
export function ErrorView({
  title = t('The library did not load'),
  message,
  onRetry,
  children,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <View className="flex-1 items-center justify-center bg-background">
      <Empty symbol="vein" stock="sakura" title={title} text={message}>
        {onRetry ? <Button title={t('Try again')} icon="refresh" onPress={onRetry} /> : null}
        {children}
      </Empty>
    </View>
  );
}
