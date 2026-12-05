/**
 * Colours for the few places that need them as values (navigation, spinners, status bar, the reader).
 * Everything else is styled with Tailwind classes; the tokens live in src/global.css (shadcn/ui
 * style) and these mirror them.
 */
import { colorScheme as nwColorScheme } from 'nativewind';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { usePrefs } from './prefs';

const hsl = (h: number, s: number, l: number, a = 1) => (a === 1 ? `hsl(${h}, ${s}%, ${l}%)` : `hsla(${h}, ${s}%, ${l}%, ${a})`);

export const palette = {
  dark: {
    bg: hsl(240, 10, 3.9),
    card: hsl(240, 6, 6.5),
    cardAlt: hsl(240, 3.7, 15.9),
    border: hsl(240, 3.7, 15.9),
    text: hsl(0, 0, 98),
    muted: hsl(240, 5, 64.9),
    accent: hsl(20.5, 90.2, 48.2),
    accentText: hsl(60, 9.1, 97.8),
    danger: hsl(0, 62.8, 50.6),
    success: hsl(142.1, 70.6, 45.3),
    overlay: hsl(240, 10, 3.9, 0.86),
  },
  light: {
    bg: hsl(0, 0, 100),
    card: hsl(0, 0, 100),
    cardAlt: hsl(240, 4.8, 95.9),
    border: hsl(240, 5.9, 90),
    text: hsl(240, 10, 3.9),
    muted: hsl(240, 3.8, 46.1),
    accent: hsl(24.6, 95, 53.1),
    accentText: hsl(60, 9.1, 97.8),
    danger: hsl(0, 72.2, 50.6),
    success: hsl(142.1, 70.6, 35.3),
    overlay: hsl(0, 0, 100, 0.9),
  },
};

export type Colors = typeof palette.dark;

export function useIsDark(): boolean {
  const system = useColorScheme();
  const { prefs } = usePrefs();
  return prefs.theme === 'system' ? system !== 'light' : prefs.theme === 'dark';
}

export function useColors(): Colors {
  return useIsDark() ? palette.dark : palette.light;
}

/** Keeps Tailwind's `dark:` classes and CSS variables on the theme chosen in Settings. */
export function useSyncColorScheme(): boolean {
  const dark = useIsDark();
  useEffect(() => {
    nwColorScheme.set(dark ? 'dark' : 'light');
  }, [dark]);
  return dark;
}

/** The page background with some transparency, for fades over artwork. */
export function backgroundAlpha(dark: boolean, alpha: number): string {
  return dark ? hsl(240, 10, 3.9, alpha) : hsl(0, 0, 100, alpha);
}
