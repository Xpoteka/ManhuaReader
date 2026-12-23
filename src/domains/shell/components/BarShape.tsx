/**
 * The tab bar and the search field as one shape (1.42.0), the way iOS 26 does it: two pieces of glass side
 * by side that share the bar's width. With `grow` at 0 the left one is the capsule of places and the right
 * one the round search button; at 1 the left one has drawn together into a round button with one place in
 * it, and the search button has flowed out over the rest. Only the right one's width moves, the left one
 * takes what is left, so they never overlap or come apart.
 *
 * AppNav draws it as the tab bar, the Library's SearchBar as the search field (it has to ride on the
 * keyboard). Both stand in the same place, so one takes over from the other without a seam. The page shows
 * through both and between them: there is no band behind.
 */
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, type SharedValue, useAnimatedStyle, type WithSpringConfig } from 'react-native-reanimated';

import { Glass } from '@/shared/ui/atoms/glass';
import { Icon } from '@/shared/ui/atoms/icon';

export const BAR_HEIGHT = 56;
export const BAR_INSET = 12;
const GAP = 8;
/** The search button's lens; it keeps its place while the glass flows out. */
const LENS = 21;

/** How the glass flows: quick to leave, and it gives a little as it settles. */
export const FLOW: WithSpringConfig = { duration: 380, dampingRatio: 0.82 };

export function BarShape({
  grow,
  searching,
  places,
  corner,
  children,
}: {
  /** 0: the tab bar; 1: the search field. */
  grow: SharedValue<number>;
  /** Which of the two it is, or is on its way to: that one takes the presses. */
  searching: boolean;
  /** The row of places. Without it (the website, whose navigation is elsewhere) the field takes the whole width. */
  places?: ReactNode;
  /** What is in the round button the places draw together into. */
  corner?: ReactNode;
  /** What is in the search glass, over the lens. */
  children?: ReactNode;
}) {
  const [full, setFull] = useState(0);
  const beside = places ? BAR_HEIGHT + GAP : 0;
  const search = useAnimatedStyle(() => ({ width: interpolate(grow.get(), [0, 1], [BAR_HEIGHT, Math.max(full - beside, BAR_HEIGHT)]) }));
  const row = useAnimatedStyle(() => ({ opacity: interpolate(grow.get(), [0, 0.45], [1, 0], Extrapolation.CLAMP) }));
  const round = useAnimatedStyle(() => ({ opacity: interpolate(grow.get(), [0.5, 0.95], [0, 1], Extrapolation.CLAMP) }));
  return (
    <View
      pointerEvents="box-none"
      className="w-full max-w-[520px] flex-row justify-end"
      style={{ height: BAR_HEIGHT, gap: GAP }}
      onLayout={(e) => setFull(Math.round(e.nativeEvent.layout.width))}>
      {places ? (
        <View className="min-w-0 flex-1">
          <Glass radius={BAR_HEIGHT / 2} style={styles.fill}>
            <Animated.View pointerEvents={searching ? 'none' : 'auto'} aria-hidden={searching} style={[styles.fill, styles.clip, row]}>
              {places}
            </Animated.View>
            <Animated.View pointerEvents={searching ? 'auto' : 'none'} aria-hidden={!searching} style={[StyleSheet.absoluteFill, round]}>
              {corner}
            </Animated.View>
          </Glass>
        </View>
      ) : null}
      <Animated.View style={[{ height: BAR_HEIGHT }, search]}>
        <Glass radius={BAR_HEIGHT / 2} style={styles.fill}>
          <View pointerEvents="none" className="absolute" style={{ left: (BAR_HEIGHT - LENS) / 2 - 1, top: (BAR_HEIGHT - LENS) / 2 - 1 }}>
            <Icon name="search" size={LENS} className="text-foreground" />
          </View>
          {children}
        </Glass>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: 'hidden', borderRadius: BAR_HEIGHT / 2 },
});
