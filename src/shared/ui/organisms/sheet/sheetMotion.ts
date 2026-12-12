/** How a bottom sheet moves: in, out, and back into place. When a swipe closes it is in src/shared/ui/organisms/sheet/sheet.ts. */
import { Easing, type WithSpringConfig, type WithTimingConfig } from 'react-native-reanimated';

export { closeDuration, shouldDismiss, shouldGoBack } from './sheet';

export const OPEN: WithTimingConfig = { duration: 280, easing: Easing.out(Easing.cubic) };
export const CLOSE: WithTimingConfig = { duration: 200, easing: Easing.in(Easing.quad) };
/** A page of a sheet let go on its way out (1.20.0): it keeps the finger's speed and slows down, never speeds up. */
export const LET_GO: WithTimingConfig = { duration: 200, easing: Easing.out(Easing.quad) };
/** Back into place after a swipe that was too short: quick, without a bounce. */
export const SETTLE: WithSpringConfig = { damping: 30, stiffness: 320, mass: 1, overshootClamping: true };
