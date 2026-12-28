/**
 * How a picture comes in (1.46.0): one that arrives quickly is simply there; only one the reader has seen
 * missing fades in. Before, every cover faded for 150 ms, also those that took 20 to load, so a screen of
 * covers never stood still.
 *
 * The fade is on a layer around the picture: expo-image loads its picture again on iOS whenever its own props
 * change, so those never do.
 */
import { Image, type ImageProps } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

/** Up to this long a picture is not missed (ms). */
export const QUICK_MS = 120;
const FADE_MS = 150;

/** expo-image's Image. `of`: which picture this is; another one starts afresh. */
export function ArrivingImage({ of, ...image }: Omit<ImageProps, 'onLoad' | 'transition'> & { of: string }) {
  const [opacity] = useState(() => new Animated.Value(1));
  // by picture, not reset by the effect: effects run again when a tab comes back (React Activity), and a picture
  // that is there does not load again to say so
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (loaded.current === of) return;
    opacity.setValue(1);
    const timer = setTimeout(() => {
      if (loaded.current !== of) opacity.setValue(0);
    }, QUICK_MS);
    return () => clearTimeout(timer);
  }, [of, opacity]);
  const onLoad = useCallback(() => {
    if (loaded.current === of) return;
    loaded.current = of;
    Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
  }, [of, opacity]);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
      <Image {...image} onLoad={onLoad} />
    </Animated.View>
  );
}
