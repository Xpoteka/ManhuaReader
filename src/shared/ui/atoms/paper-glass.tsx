/** Glass where there is no Liquid Glass (glass.tsx): the web, Android, and iOS before 26. */
import type { ReactNode } from 'react';
import { Platform, type StyleProp, View, type ViewStyle } from 'react-native';

import { cn } from '@/shared/lib/utils';

export type GlassProps = {
  /** The radius of its corners: half the height for a capsule. */
  radius: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

/** Without a blur, see-through paper left the page's words readable behind the bar's own (1.51.0): solid there. */
export function PaperGlass({ radius, style, children }: GlassProps) {
  return (
    <View
      className={cn('border-hairline border-border', Platform.select({ web: 'bg-background/80 backdrop-blur-xl backdrop-saturate-150', default: 'bg-background' }))}
      style={[{ borderRadius: radius }, Platform.OS === 'web' ? { boxShadow: EDGE } : null, style]}>
      {children}
    </View>
  );
}

/** Light caught by the upper edge, a little shade under the lower one. */
const EDGE = 'inset 0 1px 0 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 0 rgba(0, 0, 0, 0.06)';
