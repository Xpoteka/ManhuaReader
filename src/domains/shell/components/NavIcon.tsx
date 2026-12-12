/**
 * The four places' icons with a small move when pressed (1.3.0): the books clap together, the house hops
 * and lands, the calendar swings on its rings, the gear turns one tooth. Only in answer to a press, short,
 * and nothing moves with reduced motion (docs/design-system.md, Motion).
 */
import { cssInterop } from 'nativewind';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, type SharedValue, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path, type SvgProps } from 'react-native-svg';

import { cn } from '@/shared/lib/utils';

import paths from '@/shared/ui/atoms/icons.json';

export type NavIconName = 'home' | 'library' | 'calendar' | 'settings';

/** Parts of an icon's path (its "M" subpaths), so pieces can move on their own. */
const parts = (d: string, ...ranges: [number, number][]) => {
  const subs = d.match(/M[^M]*/g) ?? [d];
  return ranges.map(([a, b]) => subs.slice(a, b).join(''));
};
const [MIDDLE, LEFT, RIGHT] = parts(paths.library, [0, 3], [3, 5], [5, 7]);

function PartImpl({ d, size = 18, ...props }: SvgProps & { d: string; size?: number; className?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...props}>
      <Path d={d} fill="currentColor" fillRule="evenodd" />
    </Svg>
  );
}
cssInterop(PartImpl, { className: { target: 'style', nativeStyleToProp: { height: 'size', width: 'size' } } });

const out = (ms: number) => ({ duration: ms, easing: Easing.out(Easing.quad) });
const inOut = (ms: number) => ({ duration: ms, easing: Easing.inOut(Easing.quad) });

/** One of the places' icons. Each time `play` goes up, its move plays once. */
export function NavIcon({ name, size, className, play }: { name: NavIconName; size: number; className?: string; play: number }) {
  const still = useReducedMotion();
  const t = useSharedValue(0); // the move's own value: an angle, a height or a turn
  const u = useSharedValue(0); // a second one, where two pieces move
  const turn = useSharedValue(0); // the gear's turns add up

  useEffect(() => {
    if (!play || still) return;
    if (name === 'library') {
      // the two outer books swing in against the middle one, twice, the second time softer
      t.value = withSequence(withTiming(1, out(90)), withTiming(0, inOut(140)), withTiming(0.5, out(70)), withTiming(0, inOut(120)));
    } else if (name === 'home') {
      // up, a squash on landing, back to shape
      t.value = withSequence(withTiming(-3, out(110)), withTiming(0, { duration: 90, easing: Easing.in(Easing.quad) }));
      u.value = withSequence(withTiming(0, { duration: 200 }), withTiming(1, out(70)), withTiming(0, inOut(120)));
    } else if (name === 'calendar') {
      // hung on its rings, it swings and settles
      t.value = withSequence(withTiming(-12, out(100)), withTiming(8, inOut(150)), withTiming(-4, inOut(120)), withTiming(0, inOut(110)));
    } else {
      turn.value = withTiming(turn.value + 45, { duration: 320, easing: Easing.out(Easing.cubic) });
    }
  }, [play, still, name, t, u, turn]);

  const color = cn('text-foreground', className);
  if (name === 'library') {
    return (
      <View style={{ width: size, height: size }}>
        <Piece size={size} d={MIDDLE} className={color} />
        <Book size={size} d={LEFT} className={color} t={t} angle={14} origin="33% 86%" />
        <Book size={size} d={RIGHT} className={color} t={t} angle={-16} origin="67% 88%" />
      </View>
    );
  }
  return <Whole name={name} size={size} className={color} t={t} u={u} turn={turn} />;
}

function Piece({ size, d, className }: { size: number; d: string; className: string }) {
  return (
    <View style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      <PartImpl d={d} size={size} className={className} />
    </View>
  );
}

function Book({ size, d, className, t, angle, origin }: { size: number; d: string; className: string; t: SharedValue<number>; angle: number; origin: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${t.value * angle}deg` }] }));
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: size, height: size, transformOrigin: origin }, style]} pointerEvents="none">
      <PartImpl d={d} size={size} className={className} />
    </Animated.View>
  );
}

function Whole({
  name,
  size,
  className,
  t,
  u,
  turn,
}: {
  name: Exclude<NavIconName, 'library'>;
  size: number;
  className: string;
  t: SharedValue<number>;
  u: SharedValue<number>;
  turn: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    if (name === 'home') return { transform: [{ translateY: t.value }, { scaleX: 1 + u.value * 0.08 }, { scaleY: 1 - u.value * 0.1 }] };
    if (name === 'calendar') return { transform: [{ rotate: `${t.value}deg` }] };
    return { transform: [{ rotate: `${turn.value}deg` }] };
  });
  const origin = name === 'home' ? '50% 90%' : name === 'calendar' ? '50% 13%' : '50% 50%';
  return (
    <Animated.View style={[{ width: size, height: size, transformOrigin: origin }, style]} pointerEvents="none">
      <PartImpl d={paths[name]} size={size} className={className} />
    </Animated.View>
  );
}
