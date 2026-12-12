/** The theme chosen in Settings, apart from theme.ts so that settings can hold it without loading NativeWind. */
import { createContext, useContext } from 'react';

export type ThemeChoice = 'system' | 'dark' | 'light';

/**
 * The theme alone, in its own context (PrefsProvider fills it): covers, progress bars and icons take their
 * colours from it, and would otherwise all draw again on every change of a setting (each tap in the
 * Library's Filter is one).
 */
export const ThemeChoiceContext = createContext<ThemeChoice>('system');

/** The theme chosen in Settings, without the rest of the settings (see ThemeChoiceContext). */
export function useThemeChoice(): ThemeChoice {
  return useContext(ThemeChoiceContext);
}
