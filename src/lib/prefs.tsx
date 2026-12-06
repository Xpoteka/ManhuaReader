/** Reader settings, kept on this device. The reading mode can also be set per series. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { DEFAULT_VIEW, type LibraryView } from './library';
import { load, save } from './store';

export type ReadingMode = 'vertical' | 'paged';
export type Direction = 'ltr' | 'rtl';
export type ThemeChoice = 'system' | 'dark' | 'light';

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

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    load<Prefs>(KEY, DEFAULT_PREFS).then((p) => {
      setPrefs({ ...DEFAULT_PREFS, ...p, libraryView: { ...DEFAULT_VIEW, ...p.libraryView, filters: { ...DEFAULT_VIEW.filters, ...p.libraryView?.filters } } });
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
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsValue {
  const v = useContext(PrefsContext);
  if (!v) throw new Error('usePrefs outside PrefsProvider');
  return v;
}
