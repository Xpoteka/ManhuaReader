/** A bottom sheet of actions (a centred menu on wide screens). Works on web, Android and iOS. */
import { Modal, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radius, useColors } from '@/lib/theme';

import { Icon, IconName, T } from './ui';

export type SheetAction = { label: string; icon: IconName; onPress: () => void; destructive?: boolean; testID?: string };

export function Sheet({ title, actions, onClose }: { title?: string; actions: SheetAction[] | null; onClose: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  return (
    <Modal visible={!!actions} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, wide && { justifyContent: 'center' }]} onPress={onClose} accessibilityLabel="Close">
        <Pressable
          style={[
            styles.sheet,
            { backgroundColor: c.card, paddingBottom: 12 + insets.bottom },
            wide && { alignSelf: 'center', width: 380, borderRadius: radius.lg, paddingBottom: 12 },
          ]}>
          {title ? (
            <T bold muted style={{ paddingHorizontal: 16, paddingVertical: 10 }} numberOfLines={1}>
              {title}
            </T>
          ) : null}
          {(actions ?? []).map((a) => (
            <Pressable
              key={a.label}
              testID={a.testID}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                a.onPress();
              }}
              style={({ pressed }) => [styles.action, pressed && { backgroundColor: c.cardAlt }]}>
              <Icon name={a.icon} color={a.destructive ? c.danger : c.text} />
              <T style={a.destructive ? { color: c.danger } : undefined}>{a.label}</T>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingTop: 6 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 14 },
});
