/**
 * Swipe down to close a bottom sheet, on Android and iOS: a pan on the whole sheet that runs with the
 * sheet's list (SheetScroll) at the same time, and only moves the sheet while that list is at its top.
 * The web has its own version (SheetDrag.web.tsx) on plain touch events, so the browser keeps native scrolling.
 */
import { type ComponentProps, createContext, type ReactNode, useContext, useMemo } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollViewProps } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedScrollHandler, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { SETTLE, shouldDismiss } from './sheetMotion';

type Ctx = { scrollY: SharedValue<number>; native: ReturnType<typeof Gesture.Native> };
export type SheetStyle = ComponentProps<typeof Animated.View>['style'];
const SheetScrollCtx = createContext<Ctx | null>(null);

export function SheetDrag({
  y,
  height,
  onDismiss,
  onLayout,
  style,
  testID,
  children,
}: {
  /** How far the sheet sits below its place (0 when open). */
  y: SharedValue<number>;
  /** The sheet's height. */
  height: SharedValue<number>;
  /** Let go far or fast enough: close, from where the finger left it, at this speed (points per millisecond). */
  onDismiss: (velocity: number) => void;
  onLayout: (e: LayoutChangeEvent) => void;
  style: SheetStyle;
  testID?: string;
  children: ReactNode;
}) {
  const scrollY = useSharedValue(0);
  const dragging = useSharedValue(false);
  const base = useSharedValue(0);
  const native = useMemo(() => Gesture.Native(), []);
  const pan = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-24, 24])
    .simultaneousWithExternalGesture(native)
    .onBegin(() => {
      dragging.set(false);
    })
    .onUpdate((e) => {
      if (!dragging.get()) {
        // the list first scrolls back to its top; from there on the finger takes the sheet
        if (scrollY.get() > 0.5 || e.translationY <= 0) return;
        dragging.set(true);
        base.set(e.translationY);
      }
      y.set(Math.max(0, e.translationY - base.get()));
    })
    .onEnd((e) => {
      if (!dragging.get()) return;
      dragging.set(false);
      if (shouldDismiss(y.get(), e.velocityY / 1000, height.get())) scheduleOnRN(onDismiss, e.velocityY / 1000);
      else y.set(withSpring(0, SETTLE));
    })
    .onFinalize(() => {
      dragging.set(false);
    });
  const ctx = useMemo(() => ({ scrollY, native }), [scrollY, native]);
  return (
    <SheetScrollCtx.Provider value={ctx}>
      <GestureDetector gesture={pan}>
        <Animated.View testID={testID} style={style} onLayout={onLayout}>
          {children}
        </Animated.View>
      </GestureDetector>
    </SheetScrollCtx.Provider>
  );
}

/** The sheet's list gesture, for another gesture inside the sheet that has to run alongside the list (SwipeBack). Null outside a bottom sheet. */
export function useSheetScrollGesture() {
  return useContext(SheetScrollCtx)?.native ?? null;
}

/**
 * The part of a sheet that scrolls. Use it instead of ScrollView inside a sheet, so swipe down works from the list too.
 * A long list is a FlatList with this as its `renderScrollComponent`: its `onScroll` is told where the list is.
 */
export function SheetScroll({ style, onScroll: tell, ...props }: ScrollViewProps) {
  const ctx = useContext(SheetScrollCtx);
  const fallback = useSharedValue(0);
  const scrollY = ctx?.scrollY ?? fallback;
  // (a plain call, made on the app's thread: FlatList reads the time and these from the event)
  const pass = (nativeEvent: Pick<NativeScrollEvent, 'contentOffset' | 'contentSize' | 'layoutMeasurement' | 'zoomScale'>) =>
    tell?.({ nativeEvent, timeStamp: Date.now() } as NativeSyntheticEvent<NativeScrollEvent>);
  const told = !!tell;
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
    if (told) scheduleOnRN(pass, { contentOffset: e.contentOffset, contentSize: e.contentSize, layoutMeasurement: e.layoutMeasurement, zoomScale: e.zoomScale });
  });
  const list = (
    <Animated.ScrollView {...props} style={[{ flexShrink: 1 }, style]} bounces={false} overScrollMode="never" scrollEventThrottle={16} onScroll={onScroll} />
  );
  return ctx ? <GestureDetector gesture={ctx.native}>{list}</GestureDetector> : list;
}
