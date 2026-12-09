/**
 * Swipe right to go back a page inside a sheet (1.19.0), on iOS and Android: a pan on the page that only
 * takes a finger moving right, and moves the page with it. Let go a third of the way across or with a
 * flick and the page slides off the rest of the way; less and it springs back. Up and down stays with the
 * page's list and the sheet's swipe down. The web has its own version (SwipeBack.web.tsx) on touch events.
 */
import type { ReactNode } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useSheetScrollGesture, type SheetStyle } from './SheetDrag';
import { closeDuration, LET_GO, SETTLE, shouldGoBack } from './sheetMotion';

export type SwipeBackProps = {
  /** How far right of its place the page is (0: in place). */
  x: SharedValue<number>;
  /** How wide the page is: where it has gone. */
  width: SharedValue<number>;
  /** A finger took the page (true), or let it spring back into place (false): show what lies under it, or stop. */
  onPeek: (on: boolean) => void;
  /** The page slid off: show the page under it. */
  onBack: () => void;
  style?: SheetStyle;
  testID?: string;
  children: ReactNode;
};

export function SwipeBack({ x, width, onPeek, onBack, style, testID, children }: SwipeBackProps) {
  const still = useReducedMotion();
  const list = useSheetScrollGesture();
  const base = useSharedValue(0);
  let pan = Gesture.Pan()
    .activeOffsetX(12)
    .failOffsetX(-12)
    .failOffsetY([-12, 12])
    .onStart((e) => {
      base.set(e.translationX);
      scheduleOnRN(onPeek, true);
    })
    .onUpdate((e) => {
      x.set(Math.max(0, e.translationX - base.get()));
    })
    .onEnd((e) => {
      const v = e.velocityX / 1000;
      if (shouldGoBack(x.get(), v, width.get())) {
        const timing = still ? { duration: 0 } : { ...LET_GO, duration: closeDuration(width.get() - x.get(), v) };
        x.set(
          withTiming(width.get(), timing, (done) => {
            if (done) scheduleOnRN(onBack);
          }),
        );
      } else {
        x.set(
          withSpring(0, SETTLE, (done) => {
            if (done) scheduleOnRN(onPeek, false);
          }),
        );
      }
    });
  // the list scrolls up and down as before; this only ever takes a sideways finger
  if (list) pan = pan.simultaneousWithExternalGesture(list);
  return (
    <GestureDetector gesture={pan}>
      <Animated.View testID={testID} style={style}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
