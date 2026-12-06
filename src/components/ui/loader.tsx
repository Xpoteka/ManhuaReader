import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { cn } from '@/lib/utils';

const SIZES = { default: [4, 6, 8], lg: [8, 12, 16] } as const;

function Dot({ size, delay, className }: { size: number; delay: number; className?: string }) {
  const [opacity] = useState(() => new Animated.Value(0.25));
  useEffect(() => {
    const beat = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.25, duration: 300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.delay(400),
      ]),
    );
    // every Loader on screen beats on one clock: start at the next whole second, plus this dot's offset
    const start = setTimeout(() => beat.start(), (delay - (Date.now() % 1000) + 1000) % 1000);
    return () => {
      clearTimeout(start);
      beat.stop();
    };
  }, [opacity, delay]);
  return (
    <Animated.View
      className={cn('rounded-full bg-foreground', className)}
      style={{ width: size, height: size, opacity }}
    />
  );
}

/**
 * The busy sign: the logo's three dots growing left to right and beating in turn (each fades 25% to 100% and
 * back over a second, 150ms apart). It takes the colour given by a `bg-*` class (the text colour around it).
 */
export function Loader({ size = 'default', className, label = 'Loading' }: { size?: 'default' | 'lg'; className?: string; label?: string }) {
  const sizes = SIZES[size];
  return (
    <View role="progressbar" accessibilityLabel={label} className={cn('flex-row items-center', size === 'lg' ? 'gap-1.5' : 'gap-[3px]')}>
      {sizes.map((s, i) => (
        <Dot key={i} size={s} delay={i * 150} className={className} />
      ))}
    </View>
  );
}
