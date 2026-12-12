import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { lift, useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { MrSymbol, type SymbolName } from '@/shared/ui/atoms/symbol';
import { Text } from '@/shared/ui/atoms/text';

/** The app speaking: a speech balloon for a toast ("You are offline.") or a hint. At most two lines. */
export function Balloon({
  children,
  symbol,
  lead,
  tail = 'down',
  toast,
  className,
  testID,
}: {
  children: React.ReactNode;
  symbol?: SymbolName;
  /** Drawn where the Symbol goes, e.g. the flat Seal of "Added to your library." */
  lead?: ReactNode;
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
      {symbol ? <MrSymbol name={symbol} size={22} color={c.text} ground={c.popover} /> : lead}
      <Text variant="ui" className="shrink text-popover-foreground">
        {children}
      </Text>
    </View>
  );
}

/** A toast that says what just happened and goes away after a moment: `[message, say]`. */
export function useToast(ms = 2600): [string | null, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const say = (m: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(m);
    timer.current = setTimeout(() => setMessage(null), ms);
  };
  return [message, say];
}
