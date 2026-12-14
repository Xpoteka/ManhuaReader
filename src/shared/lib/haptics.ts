/**
 * Haptics (1.30.1): a buzz under the finger for a switch you can't look at, like 18+ from a held tab.
 * On and off feel different, so the hand knows which way it went: on is a firmer double tap (iOS's
 * "success"; Android's own toggle-on), off a single lighter tap, and a switch that failed the system's
 * error buzz. Android uses its haptic constants (no VIBRATE permission, follows the system's
 * touch-feedback setting); the web has none (desktop browsers can't, phone browsers only vibrate).
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/** `breakthrough` (1.31.0): one heavy thud, a new cultivation realm reached. */
export type Feel = 'on' | 'off' | 'failed' | 'breakthrough';

type Plan =
  | { kind: 'android'; type: Haptics.AndroidHaptics }
  | { kind: 'impact'; style: Haptics.ImpactFeedbackStyle }
  | { kind: 'notification'; type: Haptics.NotificationFeedbackType }
  | null;

/** Which buzz a feeling is on a platform (null: none). */
export function hapticFor(os: string, feel: Feel): Plan {
  if (feel === 'breakthrough') {
    if (os === 'android') return { kind: 'android', type: Haptics.AndroidHaptics.Confirm };
    if (os === 'ios') return { kind: 'impact', style: Haptics.ImpactFeedbackStyle.Heavy };
    return null;
  }
  if (os === 'android') {
    const type = feel === 'on' ? Haptics.AndroidHaptics.Toggle_On : feel === 'off' ? Haptics.AndroidHaptics.Toggle_Off : Haptics.AndroidHaptics.Reject;
    return { kind: 'android', type };
  }
  if (os === 'ios') {
    if (feel === 'on') return { kind: 'notification', type: Haptics.NotificationFeedbackType.Success };
    if (feel === 'off') return { kind: 'impact', style: Haptics.ImpactFeedbackStyle.Medium };
    return { kind: 'notification', type: Haptics.NotificationFeedbackType.Error };
  }
  return null;
}

/** Buzz; never throws (no engine, Low Power Mode, haptics off in the system's settings). */
export function buzz(feel: Feel): void {
  const plan = hapticFor(Platform.OS, feel);
  if (!plan) return;
  const done =
    plan.kind === 'android'
      ? Haptics.performAndroidHapticsAsync(plan.type)
      : plan.kind === 'impact'
        ? Haptics.impactAsync(plan.style)
        : Haptics.notificationAsync(plan.type);
  done.catch(() => {});
}
