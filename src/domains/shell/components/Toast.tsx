/**
 * The app's voice after an action, wherever the reader is by then: a Balloon toast above the tab bar.
 * An ask for a series answers after a while, so its "Added." or "Did not work." must show on whatever
 * screen is open. Screens call `useAppToast()`; the provider sits around the whole app.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { useTabBarSpace } from './AppNav';
import { useColors } from '@/shared/lib/theme';

import { Balloon } from '@/shared/ui/molecules/balloon';
import { SealMark } from '@/shared/ui/atoms/seal';
import { MrSymbol, type SymbolName } from '@/shared/ui/atoms/symbol';

type Toast = { id: number; text: string; seal?: boolean; symbol?: SymbolName; testID?: string };
type Say = (text: string, opts?: { seal?: boolean; symbol?: SymbolName; testID?: string; ms?: number }) => void;

const ToastContext = createContext<Say | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const say = useCallback<Say>((text, opts = {}) => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++seq.current;
    setToast({ id, text, seal: opts.seal, symbol: opts.symbol, testID: opts.testID });
    timer.current = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), opts.ms ?? 3200);
  }, []);
  const value = useMemo(() => say, [say]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? <ToastBalloon toast={toast} /> : null}
    </ToastContext.Provider>
  );
}

function ToastBalloon({ toast }: { toast: Toast }) {
  const space = useTabBarSpace();
  const c = useColors();
  return (
    <View className="absolute left-4 right-4 items-start" style={{ bottom: space + 16 }} pointerEvents="none">
      <Balloon
        toast
        tail="none"
        testID={toast.testID ?? 'app-toast'}
        lead={
          toast.seal ? <SealMark size={24} flat /> : toast.symbol ? <MrSymbol name={toast.symbol} size={22} color={c.text} ground={c.popover} /> : undefined
        }>
        {toast.text}
      </Balloon>
    </View>
  );
}

export function useAppToast(): Say {
  const v = useContext(ToastContext);
  if (!v) throw new Error('useAppToast outside ToastProvider');
  return v;
}
