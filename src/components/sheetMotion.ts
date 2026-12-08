/** How a bottom sheet moves: in, out, and back into place. When a swipe closes it is in src/lib/sheet.ts. */
import { Easing, type WithSpringConfig, type WithTimingConfig } from 'react-native-reanimated';

export { closeDuration, shouldDismiss } from '@/lib/sheet';

export const OPEN: WithTimingConfig = { duration: 280, easing: Easing.out(Easing.cubic) };
export const CLOSE: WithTimingConfig = { duration: 200, easing: Easing.in(Easing.quad) };
/** Back into place after a swipe that was too short: quick, without a bounce. */
export const SETTLE: WithSpringConfig = { damping: 30, stiffness: 320, mass: 1, overshootClamping: true };
