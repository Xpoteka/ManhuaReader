import { View } from 'react-native';

import { lift, useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { MrSymbol, type SymbolName } from './symbol';
import { Text } from './text';

/** The app speaking: a speech balloon for a toast ("You are offline.") or a hint. At most two lines. */
export function Balloon({
  children,
  symbol,
  tail = 'down',
  toast,
  className,
  testID,
}: {
  children: React.ReactNode;
  symbol?: SymbolName;
  tail?: 'down' | 'up' | 'none';
  toast?: boolean;
  className?: string;
  testID?: string;
}) {
  const c = useColors();
  return (
    <View
      testID={testID}
      role={toast ? 'status' : undefined}
      aria-live={toast ? 'polite' : undefined}
      className={cn('max-w-[300px] flex-row items-center gap-3 rounded-xl border-rule border-foreground bg-popover px-4 py-3', className)}
      style={toast ? lift(c) : undefined}>
      {tail !== 'none' ? (
        <View
          className={cn(
            'absolute left-[30px] h-3.5 w-3.5 rotate-45 bg-popover',
            tail === 'down' ? '-bottom-[8.5px] border-b-rule border-r-rule' : '-top-[8.5px] border-l-rule border-t-rule',
            'border-foreground',
          )}
        />
      ) : null}
      {symbol ? <MrSymbol name={symbol} size={22} color={c.text} ground={c.popover} /> : null}
      <Text variant="ui" className="shrink text-popover-foreground">
        {children}
      </Text>
    </View>
  );
}
