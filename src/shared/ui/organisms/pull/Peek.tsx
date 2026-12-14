/**
 * Pulled too far (1.31.0): the ink spirit comes down on a thread beside the pull sign, sways and waves, and
 * goes back up when the finger lets go. Home's easter egg; RefreshMark shows it when asked to (`peek`).
 */
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { InkSpirit } from '@/shared/ui/atoms/spirit';
import { t } from '@/shared/i18n/i18n';

const THREAD = 34;
const SPIRIT = 34;
const HIDDEN = -(THREAD + SPIRIT * 1.2 + 8);

export function Peek({ shown, beside }: { shown: boolean; beside: number }) {
  const [drop] = useState(() => new Animated.Value(HIDDEN));
  const [sway] = useState(() => new Animated.Value(0));
  const [out, setOut] = useState(shown);
  if (shown && !out) setOut(true);

  useEffect(() => {
    if (shown) {
      const swing = Animated.loop(
        Animated.sequence([
          Animated.timing(sway, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(sway, { toValue: -1, duration: 700, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ]),
      );
      Animated.spring(drop, { toValue: 0, friction: 5, tension: 70, useNativeDriver: true }).start();
      swing.start();
      return () => swing.stop();
    }
    const up = Animated.timing(drop, { toValue: HIDDEN, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true });
    up.start(({ finished }) => {
      if (finished) setOut(false);
    });
    return () => up.stop();
  }, [shown, drop, sway]);

  if (!out) return null;
  const rotate = sway.interpolate({ inputRange: [-1, 1], outputRange: ['-9deg', '9deg'] });
  // hung from the top of its thread, so it sways like a pendulum
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: '50%', marginLeft: beside }}>
      <Animated.View testID="peek" style={{ alignItems: 'center', transformOrigin: 'top', transform: [{ translateY: drop }, { rotate }] }}>
        <View className="bg-foreground" style={{ width: 1.5, height: THREAD }} />
        <View style={{ marginTop: -3 }}>
          <InkSpirit size={SPIRIT} waving label={t('Hello down there')} />
        </View>
      </Animated.View>
    </View>
  );
}
