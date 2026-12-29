/**
 * The page's own colour behind the clock (1.51.0, apps): a list scrolls under it instead of between the
 * clock and the battery. Lies over a screen whose list starts at the very top.
 */
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function ClockStrip() {
  const { top } = useSafeAreaInsets();
  if (Platform.OS === 'web' || !top) return null;
  return <View testID="clock-strip" pointerEvents="none" className="absolute inset-x-0 top-0 bg-background" style={{ height: top }} />;
}
