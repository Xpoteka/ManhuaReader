/**
 * A sheet of actions rising from the bottom of a phone, or a ruled menu on a wide screen, and the ruled
 * dialog that asks one question. Behind both the page is toned back: a scrim with screentone, no blur.
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { lift, useColors } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { Button } from './ui/button';
import { Icon, type IconName } from './ui/icon';
import { Text } from './ui/text';
import { Tone } from './ui/tone';

export type SheetAction = { label: string; icon: IconName; onPress: () => void; destructive?: boolean; testID?: string };

/** The page behind a sheet or a dialog: black at 45% with level 3 dots. */
export function Scrim({ onPress, children, className }: { onPress: () => void; children: ReactNode; className?: string }) {
  return (
    <Pressable className={cn('flex-1 bg-[hsl(var(--scrim)/0.45)]', className)} onPress={onPress} accessibilityLabel="Close">
      <Tone level={3} color="rgba(0,0,0,0.35)" />
      {children}
    </Pressable>
  );
}

/** The bottom sheet (phone) or ruled panel (wide) that holds any content. */
export function SheetFrame({ visible, onClose, children, testID }: { visible: boolean; onClose: () => void; children: ReactNode; testID?: string }) {
  const insets = useSafeAreaInsets();
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  return (
    <Modal visible={visible} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <Scrim onPress={onClose} className={wide ? 'items-center justify-center' : 'justify-end'}>
        <Pressable
          testID={testID}
          className={cn(
            'bg-popover p-2',
            wide ? 'w-[320px] rounded-[20px] border-rule border-foreground' : 'rounded-t-xl border-t-rule border-foreground pb-4',
          )}
          style={[wide ? lift(c) : { paddingBottom: 16 + insets.bottom }, wide && width > 900 ? { width: 380 } : null]}>
          {!wide ? <View className="mb-2 mt-1 h-1 w-9 self-center rounded-full bg-foreground" /> : null}
          {children}
        </Pressable>
      </Scrim>
    </Modal>
  );
}

export function Sheet({ title, actions, onClose }: { title?: string; actions: SheetAction[] | null; onClose: () => void }) {
  return (
    <SheetFrame visible={!!actions} onClose={onClose}>
      {title ? (
        <Text variant="caption-strong" numberOfLines={1} className="px-3 py-2 text-muted-foreground">
          {title}
        </Text>
      ) : null}
      {(actions ?? []).map((a) => (
        <Pressable
          key={a.label}
          testID={a.testID}
          role="button"
          onPress={() => {
            onClose();
            a.onPress();
          }}
          className={cn('h-12 flex-row items-center gap-3 rounded-md px-3 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
          <Icon name={a.icon} size={18} className={a.destructive ? 'text-destructive' : 'text-muted-foreground'} />
          <Text className={cn('font-sans text-[15px] leading-5', a.destructive && 'text-destructive')}>{a.label}</Text>
        </Pressable>
      ))}
    </SheetFrame>
  );
}

type Question = { title: string; text: string; ok: string; destructive?: boolean };

/**
 * A ruled dialog that asks one question: `const [ask, dialog] = useConfirm()`, render `dialog`, then
 * `if (await ask({ title, text, ok })) ...`. Cancel sits left of the confirming action.
 */
export function useConfirm(): [(q: Question) => Promise<boolean>, ReactNode] {
  const c = useColors();
  const [q, setQ] = useState<Question | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const ask = useCallback((question: Question) => {
    setQ(question);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  const answer = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setQ(null);
  };
  const dialog = (
    <Modal visible={!!q} transparent animationType="fade" onRequestClose={() => answer(false)}>
      <Scrim onPress={() => answer(false)} className="items-center justify-center p-6">
        <Pressable
          testID="confirm-dialog"
          role="alertdialog"
          className="w-full max-w-[400px] gap-2 rounded-xl border-rule border-keyline bg-card p-5"
          style={lift(c)}>
          <Text variant="subheading">{q?.title}</Text>
          <Text variant="muted">{q?.text}</Text>
          <View className="mt-3 flex-row justify-end gap-2">
            <Button testID="confirm-cancel" variant="ghost" title="Cancel" onPress={() => answer(false)} />
            <Button testID="confirm-ok" variant={q?.destructive ? 'destructive' : 'default'} title={q?.ok ?? 'OK'} onPress={() => answer(true)} />
          </View>
        </Pressable>
      </Scrim>
    </Modal>
  );
  return [ask, dialog];
}
