/** Apple's Liquid Glass from iOS 26 on, thin paper before it (glass.tsx). */
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';

import { useIsDark } from '@/shared/lib/theme';

import { type GlassProps, PaperGlass } from './paper-glass';

export type { GlassProps };

/** Some iOS 26 betas lack the call and would crash (expo/expo#40911): both are asked, once. */
const LIQUID = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

export function Glass({ radius, style, children }: GlassProps) {
  const dark = useIsDark();
  if (!LIQUID) return <PaperGlass radius={radius} style={style}>{children}</PaperGlass>;
  return (
    <GlassView glassEffectStyle="regular" isInteractive colorScheme={dark ? 'dark' : 'light'} style={[{ borderRadius: radius }, style]}>
      {children}
    </GlassView>
  );
}
