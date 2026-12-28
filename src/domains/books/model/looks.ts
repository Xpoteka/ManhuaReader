/**
 * The three page colours of a book (Text and colours) and what goes with them (1.51.0): the bars, the contents
 * and the menu are drawn in the page's colours, not in the app's.
 */
import type { BookTheme } from '@/domains/settings/hooks/prefs';
import { type Colors, palette } from '@/shared/lib/palette';

export const BOOK_COLORS: Record<BookTheme, Colors> = {
  paper: palette.light,
  sepia: {
    ...palette.light,
    bg: '#f4ecd8',
    card: '#faf4e4',
    cardAlt: '#e9dfc6',
    popover: '#faf4e4',
    border: '#dccfb4',
    text: '#3b2f22',
    muted: '#655541',
    ink: '#3b2f22',
    inkText: '#faf4e4',
    sealInk: '#a92810',
    keyline: '#3b2f22',
    tone: '#d3c5a6',
    toneStrong: '#8f7f61',
  },
  night: { ...palette.dark, text: '#e8e4dc', ink: '#e8e4dc' },
};
