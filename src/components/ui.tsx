/** Small shared building blocks: text, buttons, loading and error states. */
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextProps, View, ViewStyle } from 'react-native';

import { radius, useColors } from '@/lib/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) {
  const c = useColors();
  return <MaterialCommunityIcons name={name} size={size} color={color ?? c.text} />;
}

export function T({ style, muted, bold, size, ...props }: TextProps & { muted?: boolean; bold?: boolean; size?: number }) {
  const c = useColors();
  return (
    <Text
      {...props}
      style={[{ color: muted ? c.muted : c.text, fontSize: size ?? 15 }, bold && { fontWeight: '700' }, style]}
    />
  );
}

export function Button({
  title,
  onPress,
  icon,
  kind = 'primary',
  disabled,
  busy,
  style,
  testID,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  busy?: boolean;
  style?: ViewStyle;
  testID?: string;
}) {
  const c = useColors();
  const bg = kind === 'primary' ? c.accent : kind === 'danger' ? c.danger : kind === 'secondary' ? c.cardAlt : 'transparent';
  const fg = kind === 'primary' ? c.accentText : kind === 'danger' ? '#fff' : c.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: c.border },
        style,
      ]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={{ color: fg, fontWeight: '600', fontSize: 15 }}>{title}</Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  color,
  size = 24,
  testID,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  color?: string;
  size?: number;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={size} color={color} />
    </Pressable>
  );
}

export function Loading({ label }: { label?: string }) {
  const c = useColors();
  return (
    <View style={[styles.center, { backgroundColor: c.bg }]}>
      <ActivityIndicator size="large" color={c.accent} />
      {label ? <T muted style={{ marginTop: 12 }}>{label}</T> : null}
    </View>
  );
}

export function ErrorView({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.center, { backgroundColor: c.bg }]}>
      <Icon name="alert-circle-outline" size={40} color={c.muted} />
      <T style={{ textAlign: 'center', marginTop: 12, maxWidth: 420 }}>{message}</T>
      {onRetry ? <Button title="Try again" icon="refresh" onPress={onRetry} style={{ marginTop: 16 }} /> : null}
      {children}
    </View>
  );
}

export function Empty({ icon, title, text }: { icon: IconName; title: string; text?: string }) {
  const c = useColors();
  return (
    <View style={[styles.center, { paddingVertical: 60 }]}>
      <Icon name={icon} size={44} color={c.muted} />
      <T bold size={17} style={{ marginTop: 12, textAlign: 'center' }}>
        {title}
      </T>
      {text ? (
        <T muted style={{ marginTop: 6, textAlign: 'center', maxWidth: 420 }}>
          {text}
        </T>
      ) : null}
    </View>
  );
}

export function Badge({ count }: { count: number }) {
  const c = useColors();
  if (count <= 0) return null;
  return (
    <View style={[styles.badge, { backgroundColor: c.accent }]}>
      <Text style={{ color: c.accentText, fontSize: 12, fontWeight: '700' }}>{count > 999 ? '999+' : count}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress, testID }: { label: string; active?: boolean; onPress: () => void; testID?: string }) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: active ? c.accent : c.cardAlt }]}>
      <Text style={{ color: active ? c.accentText : c.text, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  iconButton: { padding: 6, alignItems: 'center', justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, minWidth: 22, alignItems: 'center' },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
});
