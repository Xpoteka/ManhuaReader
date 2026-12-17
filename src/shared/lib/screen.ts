import { Platform, useWindowDimensions } from 'react-native';

/** From this window width the app shows a sidebar instead of a bottom bar, and sheets are panels instead of drawers. */
export const WIDE_SCREEN = 900;

/**
 * How the app's navigation shows (1.33.0):
 * - `bar`: the floating tab bar at the bottom. The apps (phones and tablets) always have it, whatever their width.
 * - `sidebar`: the sidebar on the left. The website from WIDE_SCREEN wide.
 * - `burger`: the website in a narrower window: a top bar whose menu button slides the sidebar out as a drawer.
 */
export type NavMode = 'bar' | 'sidebar' | 'burger';

export function navMode(os: typeof Platform.OS, width: number): NavMode {
  if (os !== 'web') return 'bar';
  return width >= WIDE_SCREEN ? 'sidebar' : 'burger';
}

export function useNavMode(): NavMode {
  return navMode(Platform.OS, useWindowDimensions().width);
}
