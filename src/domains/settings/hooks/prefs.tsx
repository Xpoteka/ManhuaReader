/** Reader settings, kept on this device. The reader starts by the series' kind (readerStart.ts); a series can have its own mode and direction. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import type { PictureQuality } from '@/shared/lib/connection';
import { DEFAULT_VIEW, type LibraryView, savedView } from '@/domains/library/model/library';
import { loadRaw, save } from '@/shared/lib/store';
import { type Direction, type ReaderStarts, readerSetup, type ReadingMode, savedStarts, DEFAULT_STARTS } from '../model/readerStart';
import { type AutoSavePrefs, DEFAULT_AUTO_SAVE, savedAutoSave } from '../model/autoSave';
import { type ThemeChoice, ThemeChoiceContext } from '@/shared/lib/themeChoice';

export type { ThemeChoice };

export type { Direction, ReadingMode };
/** The page of the book reader (1.6.0). */
export type BookTheme = 'paper' | 'sepia' | 'night';
/** How an EPUB is read: a page at a time, or one long scroll (1.6.1). */
export type BookFlow = 'pages' | 'scroll';
/** What the Library shows: manhua, ebooks or audiobooks (1.6.0). */
export type LibraryKindPick = 'comics' | 'ebook' | 'audiobook';
/** Compression level used for saved chapters (docs/resilient-reading-paper.md §6.1). */
export type OfflineQuality = 'compact' | 'balanced' | 'original';

export type Prefs = AutoSavePrefs & {
  /** How the reader starts, by the series' kind: manga paged right to left, manhwa and manhua vertical (1.36.0). */
  starts: ReaderStarts;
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
  /** Per-series page direction, by series id (1.36.0; before, one direction for every series). */
  seriesDirection: Record<string, Direction>;
  /** Wide screens: the sidebar folded to a rail of icons. */
  railFolded: boolean;
  /** "Keep on this device", by series id: new chapters are saved as they arrive (apps only). */
  keep: Record<string, boolean>;
  /** "Tidy up after reading": a saved chapter leaves this device a week after it was finished. */
  tidyUp: boolean;
  /** The Library's sort and filters. */
  libraryView: LibraryView;
  /** The Calendar: my library or the whole server; null: mine once there is something in it (1.50.0). */
  calendarScope: 'mine' | 'server' | null;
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
  /** Offline saved-chapter quality: compact (720px lite), balanced (device-sized WebP/AVIF), or original scans. */
  offlineQuality: OfflineQuality;
  /** Optional OLED night dimming for bright comic pages to cut display power draw & glare. */
  darkPaper: boolean;
};

export const DEFAULT_PREFS: Prefs = {
  starts: DEFAULT_STARTS,
  gap: 0,
  maxWidth: 800,
  tapToTurn: true,
  keepAwake: true,
  theme: 'system',
  seriesMode: {},
  seriesDirection: {},
  railFolded: false,
  keep: {},
  tidyUp: false,
  libraryView: DEFAULT_VIEW,
  calendarScope: null,
  bookFont: 100,
  bookTheme: 'paper',
  bookFlow: 'pages',
  audioRate: 1,
  skipSeconds: 30,
  playerText: false,
  pictureQuality: 'auto',
  offlineQuality: 'balanced',
  ...DEFAULT_AUTO_SAVE,
  darkPaper: false,
};

const KEY = 'manhuareader.prefs';

type PrefsValue = {
  prefs: Prefs;
  loaded: boolean;
  update: (patch: Partial<Prefs>) => void;
  /** The reader's mode and direction for a series of this type ("Manga", "Manhwa" ...). */
  setupFor: (seriesId: number, type: string | null | undefined) => { mode: ReadingMode; direction: Direction };
  setSeriesMode: (seriesId: number, mode: ReadingMode | null) => void;
  setSeriesDirection: (seriesId: number, direction: Direction) => void;
};

const PrefsContext = createContext<PrefsValue | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    // `mode` and `direction`: what an app before 1.36.0 saved, one for every series; `commuteBufferMb` and
    // `smartSeries`: before 1.49.0 (not `load`, whose defaults would hide that the new choice is missing)
    type Old = { mode?: unknown; direction?: unknown; commuteBufferMb?: unknown; smartSeries?: unknown };
    loadRaw<Partial<Prefs> & Old>(KEY, {}).then(({ mode, direction, commuteBufferMb, smartSeries, ...p }) => {
      setPrefs({ ...DEFAULT_PREFS, ...p, ...savedAutoSave({ ...p, commuteBufferMb, smartSeries }), starts: savedStarts(p.starts, { mode, direction }), libraryView: savedView(p.libraryView) });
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

  const setupFor = useCallback(
    (id: number, type: string | null | undefined) =>
      readerSetup(prefs.starts, { mode: prefs.seriesMode[String(id)], direction: prefs.seriesDirection[String(id)] }, type),
    [prefs],
  );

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

  const setSeriesDirection = useCallback((id: number, direction: Direction) => {
    setPrefs((old) => {
      const next = { ...old, seriesDirection: { ...old.seriesDirection, [String(id)]: direction } };
      void save(KEY, next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ prefs, loaded, update, setupFor, setSeriesMode, setSeriesDirection }),
    [prefs, loaded, update, setupFor, setSeriesMode, setSeriesDirection],
  );
  return (
    <PrefsContext.Provider value={value}>
      <ThemeChoiceContext.Provider value={prefs.theme}>{children}</ThemeChoiceContext.Provider>
    </PrefsContext.Provider>
  );
}

export function usePrefs(): PrefsValue {
  const v = useContext(PrefsContext);
  if (!v) throw new Error('usePrefs outside PrefsProvider');
  return v;
}
