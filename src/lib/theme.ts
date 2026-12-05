import { useColorScheme } from 'react-native';

import { usePrefs } from './prefs';

export const palette = {
  dark: {
    bg: '#0f1115',
    card: '#181b21',
    cardAlt: '#20242c',
    border: '#2a2f38',
    text: '#eef0f4',
    muted: '#9aa3b2',
    accent: '#f0a04b',
    accentText: '#1a1205',
    danger: '#ef5b5b',
    success: '#4cc38a',
    overlay: 'rgba(10,12,16,0.92)',
  },
  light: {
    bg: '#f6f7f9',
    card: '#ffffff',
    cardAlt: '#eef0f3',
    border: '#dde1e7',
    text: '#14171c',
    muted: '#5d6675',
    accent: '#d9822b',
    accentText: '#ffffff',
    danger: '#d64545',
    success: '#2f9e6b',
    overlay: 'rgba(250,250,252,0.95)',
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

export const radius = { sm: 6, md: 10, lg: 14 };
