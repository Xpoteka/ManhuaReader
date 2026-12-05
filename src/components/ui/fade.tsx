/** A vertical fade from transparent to a colour (CSS linear-gradient: web, and React Native 0.76+). */
import { View, type ViewStyle } from 'react-native';

export function Fade({ color, style }: { color: (alpha: number) => string; style?: ViewStyle }) {
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `${color(t * t * (3 - 2 * t))} ${Math.round(t * 100)}%`).join(', ');
  return (
    <View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundImage: `linear-gradient(to bottom, ${stops})` } as ViewStyle, style]}
    />
  );
}
