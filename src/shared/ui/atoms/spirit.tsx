/**
 * The ink spirit (1.31.0): a drop of ink with paper eyes and seal-red cheeks, the app's little easter-egg
 * character. It dangles down when Home is pulled too far, and sits in the cultivation realm.
 */
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

import { useColors } from '@/shared/lib/theme';

export function InkSpirit({ size = 48, waving, label }: { size?: number; waving?: boolean; label?: string }) {
  const c = useColors();
  return (
    <Svg
      width={size}
      height={(size * 56) / 48}
      viewBox="0 0 48 56"
      accessibilityLabel={label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? 'yes' : 'no'}
      role={label ? 'img' : undefined}>
      <Path d="M24 2 C30 14 42 22 42 36 A18 18 0 0 1 6 36 C6 22 18 14 24 2 Z" fill={c.ink} />
      {waving ? (
        <>
          <Path d="M40.5 31 Q46 27 45 20" stroke={c.ink} strokeWidth={3.2} strokeLinecap="round" fill="none" />
          <Path d="M7.5 31 Q2 27 3 20" stroke={c.ink} strokeWidth={3.2} strokeLinecap="round" fill="none" />
        </>
      ) : null}
      <Ellipse cx={17} cy={34} rx={2.6} ry={3.4} fill={c.inkText} />
      <Ellipse cx={31} cy={34} rx={2.6} ry={3.4} fill={c.inkText} />
      <Circle cx={12.5} cy={41} r={3} fill={c.seal} opacity={0.7} />
      <Circle cx={35.5} cy={41} r={3} fill={c.seal} opacity={0.7} />
      <Path d="M21 41 Q24 44.5 27 41" stroke={c.inkText} strokeWidth={1.6} strokeLinecap="round" fill="none" />
    </Svg>
  );
}
