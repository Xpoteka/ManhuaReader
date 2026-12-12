/** Reader settings, kept on this device. The reading mode can also be set per series. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import type { PictureQuality } from './connection';
import { DEFAULT_VIEW, type LibraryView, savedView } from './library';
import { load, save } from './store';

export type ReadingMode = 'vertical' | 'paged';
export type Direction = 'ltr' | 'rtl';
export type ThemeChoice = 'system' | 'dark' | 'light';
/** The page of the book reader (1.6.0). */
export type BookTheme = 'paper' | 'sepia' | 'night';
/** How an EPUB is read: a page at a time, or one long scroll (1.6.1). */
export type BookFlow = 'pages' | 'scroll';
/** What the Library shows: manhua, ebooks or audiobooks (1.6.0). */
export type LibraryKindPick = 'comics' | 'ebook' | 'audiobook';

export type Prefs = {
  /** Default mode: vertical (webtoon, most manhua and manhwa) or one page at a time (manga). */
  mode: ReadingMode;
  /** Paged mode: left to right, or right to left (Japanese manga). */
  direction: Direction;
  /** Vertical mode: space between pages, in points. */
  gap: number;
  /** Vertical mode on wide screens: page width limit, in points (0 = full width). */
  maxWidth: number;
  /** Paged mode: tapping the left or right edge turns the page. (Vertical mode scrolls; a tap there only shows the menu.) */
  tapToTurn: boolean;
  keepAwake: boolean;
  theme: ThemeChoice;
  /** Per-series reading mode, by series id. */
  seriesMode: Record<string, ReadingMode>;
  /** Wide screens: the sidebar folded to a rail of icons. */
  railFolded: boolean;
  /** "Keep on this device", by series id: new chapters are saved as they arrive (apps only). */
  keep: Record<string, boolean>;
  /** "Tidy up after reading": a saved chapter leaves this device a week after it was finished. */
  tidyUp: boolean;
  /** The Library's sort and filters. */
  libraryView: LibraryView;
  /** Books: text size in percent, the page's colours, and the line spacing (1.6.0). */
  bookFont: number;
  bookTheme: BookTheme;
  bookFlow: BookFlow;
  /** Audiobooks: playback speed, and how far the skip buttons jump (seconds). */
  audioRate: number;
  skipSeconds: number;
  /** The audiobook player shows the book's text to read along (1.16.0). */
  playerText: boolean;
  /** Pages and covers: lighter on mobile data and slow connections (auto), always lighter, or always as they are (1.25.0). */
  pictureQuality: PictureQuality;
};

export const DEFAULT_PREFS: Prefs = {
  mode: 'vertical',
  direction: 'ltr',
  gap: 0,
  maxWidth: 800,
  tapToTurn: true,
  keepAwake: true,
  theme: 'system',
  seriesMode: {},
  railFolded: false,
  keep: {},
  tidyUp: false,
  libraryView: DEFAULT_VIEW,
  bookFont: 100,
  bookTheme: 'paper',
  bookFlow: 'pages',
  audioRate: 1,
  skipSeconds: 30,
  playerText: false,
  pictureQuality: 'auto',
};

const KEY = 'manhuareader.prefs';

type PrefsValue = {
  prefs: Prefs;
  loaded: boolean;
  update: (patch: Partial<Prefs>) => void;
  modeFor: (seriesId: number) => ReadingMode;
  setSeriesMode: (seriesId: number, mode: ReadingMode | null) => void;
};

const PrefsContext = createContext<PrefsValue | null>(null);
/**
 * The theme alone, in its own context: covers, progress bars and icons take their colours from it, and
 * would otherwise all draw again on every change of a setting (each tap in the Library's Filter is one).
 */
export const ThemeChoiceContext = createContext<ThemeChoice>(DEFAULT_PREFS.theme);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    load<Prefs>(KEY, DEFAULT_PREFS).then((p) => {
      setPrefs({ ...DEFAULT_PREFS, ...p, libraryView: savedView(p.libraryView) });
      setLoaded(true);
    });
  }, []);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((old) => {
      const next = { ...old, ...patch };
      void save(KEY, next);
      return next;
    });
  }, []);

  const modeFor = useCallback((id: number) => prefs.seriesMode[String(id)] ?? prefs.mode, [prefs]);

  const setSeriesMode = useCallback((id: number, mode: ReadingMode | null) => {
    setPrefs((old) => {
      const seriesMode = { ...old.seriesMode };
      if (mode === null) delete seriesMode[String(id)];
      else seriesMode[String(id)] = mode;
      const next = { ...old, seriesMode };
      void save(KEY, next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ prefs, loaded, update, modeFor, setSeriesMode }), [prefs, loaded, update, modeFor, setSeriesMode]);
  return (
    <PrefsContext.Provider value={value}>
      <ThemeChoiceContext.Provider value={prefs.theme}>{children}</ThemeChoiceContext.Provider>
    </PrefsContext.Provider>
  );
}

/** The theme chosen in Settings, without the rest of the settings (see ThemeChoiceContext). */
export function useThemeChoice(): ThemeChoice {
  return useContext(ThemeChoiceContext);
}

export function usePrefs(): PrefsValue {
  const v = useContext(PrefsContext);
  if (!v) throw new Error('usePrefs outside PrefsProvider');
  return v;
}
