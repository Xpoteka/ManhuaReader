/**
 * A sheet of actions rising from the bottom of a phone, or a ruled menu on a wide screen, and the ruled
 * dialog that asks one question. Behind both the page is toned back: a scrim with screentone, no blur.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { type LayoutChangeEvent, Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { WIDE_SCREEN } from '@/shared/lib/screen';
import { lift, useColors } from '@/shared/lib/theme';
import { cn } from '@/shared/lib/utils';

import { SheetDrag, type SheetStyle } from './SheetDrag';
import { CLOSE, closeDuration, OPEN } from './sheetMotion';
import { Button } from '@/shared/ui/molecules/button';
import { Icon, type IconName } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { Tone } from '@/shared/ui/atoms/tone';
import { t } from '@/shared/i18n/i18n';

export { SheetScroll } from './SheetDrag';

export type SheetAction = { label: string; icon: IconName; onPress: () => void; destructive?: boolean; testID?: string };

/** The page behind a sheet or a dialog: black at 45% with level 3 dots. Lies behind the sheet, never around it. */
export function Scrim({ onPress, style }: { onPress: () => void; style?: SheetStyle }) {
  // Android first lays a dialog out without the bars' space and then over the whole screen; the dots were drawn
  // for the first of the two and stopped above the bottom bar (1.51.0)
  const [height, setHeight] = useState(0);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]} onLayout={Platform.OS === 'android' ? (e) => setHeight(e.nativeEvent.layout.height) : undefined}>
      <Pressable
        className="flex-1 bg-[hsl(var(--scrim)/0.45)]"
        onPress={onPress}
        accessibilityLabel={t('Close')}
        // the page behind doesn't scroll from here (web)
        style={Platform.OS === 'web' ? ({ touchAction: 'none' } as ViewStyle) : undefined}>
        <Tone key={height} level={3} color="rgba(0,0,0,0.35)" />
      </Pressable>
    </Animated.View>
  );
}

type FrameProps = {
  visible: boolean;
  /** Close: the scrim, the back button, a swipe down, Escape. Called once the sheet has gone down. */
  onClose: () => void;
  /** After the sheet has gone, whoever closed it: the moment to open another sheet or a dialog. */
  onHidden?: () => void;
  /**
   * The back button (Android) and Escape ask here first: return true when the sheet went back a step
   * inside (a page of the Library's Filter sheet), and it stays open.
   */
  onBack?: () => boolean;
  children: ReactNode;
  testID?: string;
  /** Colour tokens of its own (NativeWind's `vars`): a sheet over a book has the page's colours (1.51.0). */
  tokens?: ViewStyle;
};

/**
 * The bottom sheet (phone) or ruled panel (wide) that holds any content. On a phone it slides up over a
 * fading scrim and follows the finger down: a swipe down closes it. Put a sheet's long list in a
 * SheetScroll (not a ScrollView), so the list scrolls inside the sheet and swiping down works from it too.
 *
 * Which of the two goes by the width (1.15.0): a drawer below WIDE_SCREEN (a phone held sideways, a small
 * tablet, a narrow window), a panel from there. Before, a screen from 700 wide got the panel. Since 1.33.0 a
 * big tablet keeps the floating tab bar (navMode) and still gets the panel, which covers it with its scrim.
 */
export function SheetFrame(props: FrameProps) {
  const { width } = useWindowDimensions();
  return width >= WIDE_SCREEN ? <Panel {...props} /> : <BottomSheet {...props} />;
}

function Panel({ visible, onClose, onHidden, onBack, children, testID, tokens }: FrameProps) {
  const c = useColors();
  const { width, height } = useWindowDimensions();
  const hidden = useRef(onHidden);
  useEffect(() => {
    hidden.current = onHidden;
  }, [onHidden]);
  // iOS says when the fade is over (onDismiss); elsewhere the panel is gone at once
  useEffect(() => {
    if (!visible && Platform.OS !== 'ios') hidden.current?.();
  }, [visible]);
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (onBack?.() ? undefined : onClose())} onDismiss={() => hidden.current?.()}>
      {/* a page's swipe back (SwipeBack) works in a panel too: an iPad, Android in a big window */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 items-center justify-center p-6">
          <Scrim onPress={onClose} />
          <View
            testID={testID}
            className="rounded-[20px] border-rule border-foreground bg-popover p-2"
            style={[tokens, lift(c), { width: panelWidth(width), maxHeight: height - 48 }]}>
            {children}
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

function BottomSheet({ visible, onClose, onHidden, onBack, children, testID, tokens }: FrameProps) {
  const insets = useSafeAreaInsets();
  const { height: screen } = useWindowDimensions();
  const still = useReducedMotion();
  // mounted from opening until the sheet has gone down again (also after `visible` turned false)
  const [present, setPresent] = useState(visible);
  const [was, setWas] = useState(visible);
  if (visible !== was) {
    setWas(visible);
    if (visible) setPresent(true);
  }
  const y = useSharedValue(OFF); // how far below its place the sheet is
  const h = useSharedValue(0); // the sheet's height
  const measured = useRef(false);
  const leaving = useRef(false);
  const want = useRef(visible);
  const close = useRef(onClose);
  const hidden = useRef(onHidden);
  useEffect(() => {
    close.current = onClose;
    hidden.current = onHidden;
  }, [onClose, onHidden]);

  const gone = useCallback(() => {
    measured.current = false;
    y.set(OFF);
    setPresent(false);
    if (leaving.current) close.current();
    leaving.current = false;
    hidden.current?.();
  }, [y]);
  const slideAway = useCallback(
    (velocity: number) => {
      const left = Math.max(0, h.get() - y.get());
      const timing = still ? { duration: 0 } : { ...CLOSE, duration: closeDuration(left, velocity) };
      y.set(
        withTiming(h.get(), timing, (done) => {
          if (done) scheduleOnRN(gone);
        }),
      );
    },
    [gone, h, y, still],
  );
  /** Closed from inside (scrim, swipe, back): slide down first, then tell the owner. */
  const dismiss = useCallback(
    (velocity = 0) => {
      if (leaving.current) return;
      leaving.current = true;
      // not laid out yet: onLayout closes it, or its way up would undo this and the sheet stay for good (1.49.0)
      if (measured.current) slideAway(velocity);
    },
    [slideAway],
  );

  useEffect(() => {
    want.current = visible;
    if (visible) {
      leaving.current = false;
      // still on screen from a close a moment ago: come back up from there
      if (measured.current) y.set(withTiming(0, still ? { duration: 0 } : OPEN));
    } else if (measured.current && !leaving.current) {
      slideAway(0); // closed by the owner (a choice in the sheet, Done)
    }
  }, [visible, slideAway, still, y]);

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      h.set(e.nativeEvent.layout.height);
      if (measured.current) return;
      if (!want.current || leaving.current) return gone(); // closed again before it was ever shown
      measured.current = true;
      // the first time it is laid out: slide up from just below the screen's edge
      y.set(h.get());
      y.set(withTiming(0, still ? { duration: 0 } : OPEN));
    },
    [h, y, still, gone],
  );

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: h.get() ? interpolate(y.get(), [0, h.get()], [1, 0], Extrapolation.CLAMP) : 0 }));

  return (
    <Modal
      visible={visible || present}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => (onBack?.() ? undefined : dismiss())}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end">
          <Scrim onPress={() => dismiss()} style={scrimStyle} />
          <SheetDrag y={y} height={h} onDismiss={dismiss} onLayout={onLayout} testID={testID} style={[{ maxHeight: screen - insets.top - 24 }, sheetStyle]}>
            <View className="shrink rounded-t-xl border-t-rule border-foreground bg-popover p-2" style={[tokens, { paddingBottom: 16 + insets.bottom }]}>
              <View className="mb-2 mt-1 h-1 w-9 self-center rounded-full bg-foreground" />
              {children}
            </View>
          </SheetDrag>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** A panel takes the room there is (1.11.0): 405 beside the sidebar on a small screen, up to 640 on a big one. */
export function panelWidth(screen: number) {
  return Math.min(640, Math.max(360, Math.round(screen * 0.45)));
}

/** Off screen until the sheet knows its height. */
const OFF = 10000;

export function Sheet({ title, actions, onClose }: { title?: string; actions: SheetAction[] | null; onClose: () => void }) {
  // the last menu stays in the sheet while it slides away
  const [last, setLast] = useState<{ title?: string; actions: SheetAction[] } | null>(null);
  if (actions && (actions !== last?.actions || title !== last.title)) setLast({ title, actions });
  // on a phone or tablet a choice that opens a dialog or another sheet waits until this one has gone
  // (iOS shows one modal at a time); the web runs it at once
  const pending = useRef<(() => void) | null>(null);
  const shown = actions ? { title, actions } : last;
  return (
    <SheetFrame
      visible={!!actions}
      onClose={onClose}
      onHidden={() => {
        const run = pending.current;
        pending.current = null;
        run?.();
      }}>
      {shown?.title ? (
        <Text variant="caption-strong" numberOfLines={1} className="px-3 py-2 text-muted-foreground">
          {shown.title}
        </Text>
      ) : null}
      {(shown?.actions ?? []).map((a) => (
        <Pressable
          key={a.label}
          testID={a.testID}
          role="button"
          onPress={() => {
            if (!actions) return; // already on its way down
            if (Platform.OS === 'web') {
              onClose();
              a.onPress();
            } else {
              pending.current = a.onPress;
              onClose();
            }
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
    <Modal visible={!!q} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => answer(false)}>
      <View className="flex-1 items-center justify-center p-6">
        <Scrim onPress={() => answer(false)} />
        <View
          testID="confirm-dialog"
          role="alertdialog"
          className="w-full max-w-[400px] gap-2 rounded-xl border-rule border-keyline bg-card p-5"
          style={lift(c)}>
          <Text variant="subheading">{q?.title}</Text>
          <Text variant="muted">{q?.text}</Text>
          <View className="mt-3 flex-row justify-end gap-2">
            <Button testID="confirm-cancel" variant="ghost" title={t('Cancel')} onPress={() => answer(false)} />
            <Button testID="confirm-ok" variant={q?.destructive ? 'destructive' : 'default'} title={q?.ok ?? 'OK'} onPress={() => answer(true)} />
          </View>
        </View>
      </View>
    </Modal>
  );
  return [ask, dialog];
}
