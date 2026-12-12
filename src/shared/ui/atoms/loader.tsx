import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { BEAT, beatCurve, STEP } from '@/shared/lib/beat';
import { cn } from '@/shared/lib/utils';
import { t } from '@/shared/i18n/i18n';

const SIZES = { default: [4, 6, 8], md: [6, 8, 10], lg: [8, 12, 16] } as const;
const GAPS = { default: 'gap-[3px]', md: 'gap-1', lg: 'gap-1.5' } as const;

/**
 * The busy sign: the logo's three dots growing left to right and beating in turn (each fades 25% to 100% and
 * back over a second, 150ms apart). It takes the colour given by a `bg-*` class (the text colour around it).
 *
 * Every Loader reads the same clock, the second that is running, so all of them on a screen beat together.
 * One that comes up in the middle of a second starts in the middle of the beat, at once (1.21.0; before, it
 * stood still until the next whole second).
 */
export function Loader({ size = 'default', className, label = t('Loading') }: { size?: keyof typeof SIZES; className?: string; label?: string }) {
  const sizes = SIZES[size];
  const [clock] = useState(() => new Animated.Value(0));
  const strengths = useMemo(() => sizes.map((_, i) => clock.interpolate(beatCurve(i * STEP))), [clock, sizes]);
  useEffect(() => {
    const from = (Date.now() % BEAT) / BEAT;
    clock.setValue(from);
    const turn = (duration: number) => Animated.timing(clock, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true });
    let running = turn(BEAT * (1 - from));
    running.start(({ finished }) => {
      if (!finished) return;
      clock.setValue(0);
      running = Animated.loop(turn(BEAT));
      running.start();
    });
    return () => running.stop();
  }, [clock]);
  return (
    <View role="progressbar" accessibilityLabel={label} className={cn('flex-row items-center', GAPS[size])}>
      {sizes.map((s, i) => (
        // the colour is on a plain View inside: react-native-web drops the classes of an Animated.View
        <Animated.View key={i} style={{ opacity: strengths[i] }}>
          <View className={cn('rounded-full bg-foreground', className)} style={{ width: s, height: s }} />
        </Animated.View>
      ))}
    </View>
  );
}
