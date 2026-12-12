import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { cn } from '@/shared/lib/utils';

import { MARK_PATHS } from './mark-paths';
import { t } from '@/shared/i18n/i18n';

/** The glyph alone (three dots and the page), on a 100 by 100 box, in one colour. */
export function Glyph({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityElementsHidden importantForAccessibility="no">
      {MARK_PATHS.map((d, i) => (
        <Path key={i} d={d} fill={color} fillRule="evenodd" />
      ))}
    </Svg>
  );
}

/** The mark: the glyph in white on a seal-red rounded square. Untilted, it is the brand (sidebar 36, sign in 56). */
export function Mark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <View
      accessibilityLabel={t('ManhuaReader')}
      className={cn('items-center justify-center bg-seal', className)}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}>
      <Glyph size={size * 0.68} color="#ffffff" />
    </View>
  );
}
