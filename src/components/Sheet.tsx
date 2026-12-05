/** A bottom sheet of actions (a centred menu on wide screens). Works on web, Android and iOS. */
import type { LucideIcon } from 'lucide-react-native';
import { Modal, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/lib/utils';

import { Icon } from './ui/icon';
import { Text } from './ui/text';

export type SheetAction = { label: string; icon: LucideIcon; onPress: () => void; destructive?: boolean; testID?: string };

export function Sheet({ title, actions, onClose }: { title?: string; actions: SheetAction[] | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  return (
    <Modal visible={!!actions} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <Pressable className={cn('flex-1 bg-black/50', wide ? 'justify-center' : 'justify-end')} onPress={onClose} accessibilityLabel="Close">
        <Pressable
          className={cn(
            'border-border bg-popover p-2',
            wide ? 'w-[380px] self-center rounded-2xl border shadow-2xl shadow-black/40' : 'rounded-t-3xl border-t',
          )}
          style={wide ? undefined : { paddingBottom: 12 + insets.bottom }}>
          {!wide ? <View className="mb-1 mt-1 h-1 w-10 self-center rounded-full bg-muted-foreground/30" /> : null}
          {title ? (
            <Text numberOfLines={1} className="px-3 pb-2 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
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
              className={cn(
                'h-12 flex-row items-center gap-3 rounded-xl px-3 active:bg-accent',
                Platform.select({ web: 'transition-colors hover:bg-accent' }),
              )}>
              <Icon as={a.icon} size={18} className={a.destructive ? 'text-destructive' : 'text-muted-foreground'} />
              <Text className={cn('text-[15px] font-medium', a.destructive && 'text-destructive')}>{a.label}</Text>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
