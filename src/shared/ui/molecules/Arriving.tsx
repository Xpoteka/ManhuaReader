/**
 * How a picture comes in (1.46.0, 1.52.1): cached covers appear immediately without re-animating across
 * mounts, scrolls, or React `<Activity>` hide/show cycles; uncached network fetches cross-dissolve natively
 * via `expo-image`'s `transition.skipOnCacheHit`.
 *
 * `ARRIVING_TRANSITION` is a module-level constant so iOS `expo-image` props never churn and trigger reloads,
 * and web passes `null` because `expo-image` ignores `skipOnCacheHit` on web.
 *
 * Before 1.52.1, a JS `Animated.View` timer set `opacity` to `0` after 120 ms, which could hide already-
 * loaded covers permanently when `<Activity>` re-ran effects without native `<Image>` re-firing `onLoad`.
 */
import { Image, type ImageProps, type ImageTransition } from 'expo-image';
import { Platform } from 'react-native';

const FADE_MS = 150;

/** Stable native transition config (module-level constant so iOS props never churn). */
export const ARRIVING_TRANSITION: ImageTransition = { duration: FADE_MS, skipOnCacheHit: 'all' };

/** expo-image's Image. `of`: identifies the picture (retained for callers). */
export function ArrivingImage({ of: _of, ...image }: Omit<ImageProps, 'onLoad' | 'transition'> & { of: string }) {
  return <Image {...image} transition={Platform.OS === 'web' ? null : ARRIVING_TRANSITION} />;
}
