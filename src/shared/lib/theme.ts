/**
 * Colours for the few places that need them as values (navigation, the status bar, SVG drawings such as
 * Tone and Symbol, the reader). Everything else is styled with Tailwind classes; the tokens live in
 * src/global.css (Ink & Seal, docs/design-system.md) and these mirror them: Paper is light, Night is dark.
 */
import { colorScheme as nwColorScheme } from 'nativewind';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { useThemeChoice } from './themeChoice';

export { type ThemeChoice, ThemeChoiceContext, useThemeChoice } from './themeChoice';

export const palette = {
  dark: {
    bg: '#000000',
    card: '#121211',
    cardAlt: '#1e1d1b',
    popover: '#1a1a18',
    border: '#2a2927',
    text: '#f4f1ea',
    muted: '#a39e94',
    ink: '#f4f1ea',
    inkText: '#0c0b0a',
    seal: '#d3381c',
    sealText: '#ffffff',
    sealInk: '#ff7a5c',
    sealWash: '#35130b',
    keyline: '#6b675f',
    tone: '#3a3835',
    toneStrong: '#6b675f',
    danger: '#ff8597',
    success: '#7fd1a0',
    sidebar: '#0b0b0a',
    stock: { sakura: '#4a2a2c', tamago: '#463c16', wakaba: '#25402b', sora: '#1f3a4a' },
    overlay: 'rgba(0, 0, 0, 0.86)',
  },
  light: {
    bg: '#fbfaf6',
    card: '#ffffff',
    cardAlt: '#efede6',
    popover: '#ffffff',
    border: '#dedad0',
    text: '#1a1817',
    muted: '#625d55',
    ink: '#1a1817',
    inkText: '#fbfaf6',
    seal: '#d3381c',
    sealText: '#ffffff',
    sealInk: '#c02e13',
    sealWash: '#fbe5dd',
    keyline: '#1a1817',
    tone: '#cbc7bc',
    toneStrong: '#918c82',
    danger: '#a3162e',
    success: '#1f6b43',
    sidebar: '#f3f1ea',
    stock: { sakura: '#f7d9d6', tamago: '#f4e6a9', wakaba: '#d6e8ce', sora: '#cfe3ee' },
    overlay: 'rgba(251, 250, 246, 0.9)',
  },
};

/** The reader is black in both themes. */
export const readerColors = { bg: '#000000', chrome: '#141413', text: '#f4f1ea', muted: '#a39e94' };

export type Colors = typeof palette.dark;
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
  useEffect(() => {
    nwColorScheme.set(dark ? 'dark' : 'light');
  }, [dark]);
  return dark;
}

/** The one shadow of the system: a hard offset in the keyline colour, for things that float (a wide sheet, a Balloon). */
export function lift(c: Colors, pressed = false) {
  return { boxShadow: pressed ? `1px 1px 0 0 ${c.keyline}` : `3px 3px 0 0 ${c.keyline}` } as const;
}
