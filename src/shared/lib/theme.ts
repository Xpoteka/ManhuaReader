/**
 * Colours for the few places that need them as values (navigation, the status bar, SVG drawings such as
 * Tone and Symbol, the reader). Everything else is styled with Tailwind classes; the tokens live in
 * src/global.css (Ink & Seal, docs/design-system.md) and these mirror them: Paper is light, Night is dark.
 */
import { colorScheme as nwColorScheme } from 'nativewind';
import { useEffect } from 'react';
import { Platform, useColorScheme } from 'react-native';

import { type Colors, palette } from './palette';
import { useThemeChoice } from './themeChoice';

export { type Colors, palette } from './palette';

export { type ThemeChoice, ThemeChoiceContext, useThemeChoice } from './themeChoice';

/** The reader is black in both themes. */
export const readerColors = { bg: '#000000', chrome: '#141413', text: '#f4f1ea', muted: '#a39e94' };

export type Stock = keyof Colors['stock'];
export const STOCKS: Stock[] = ['sakura', 'tamago', 'wakaba', 'sora'];

/** A stock picked from a string (a series id), so a blank cover keeps its colour. */
export function stockFor(key: string | number): Stock {
  const s = String(key);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return STOCKS[Math.abs(h) % STOCKS.length];
}

export function useIsDark(): boolean {
  const system = useColorScheme();
  const theme = useThemeChoice();
  return theme === 'system' ? system === 'dark' : theme === 'dark';
}

export function useColors(): Colors {
  return useIsDark() ? palette.dark : palette.light;
}

/** Keeps Tailwind's `dark:` classes and CSS variables on the theme chosen in Settings. */
export function useSyncColorScheme(): boolean {
  const dark = useIsDark();
  const choice = useThemeChoice();
  // In the apps this overrides what React Native says the system is, for useColorScheme() too. "System" has to
  // take that back: telling it the colours of the moment kept Night on until a restart (1.51.0). On the web the
  // `dark` class is only for a name.
  const scheme = Platform.OS !== 'web' && choice === 'system' ? 'system' : dark ? 'dark' : 'light';
  useEffect(() => {
    nwColorScheme.set(scheme);
  }, [scheme]);
  return dark;
}

/** The one shadow of the system: a hard offset in the keyline colour, for things that float (a wide sheet, a Balloon). */
export function lift(c: Colors, pressed = false) {
  return { boxShadow: pressed ? `1px 1px 0 0 ${c.keyline}` : `3px 3px 0 0 ${c.keyline}` } as const;
}
