/**
 * The audiobook that is loaded, and where its mini player goes (1.16.0). Kept apart from player.tsx: the
 * player's own context changes twice a second while a book plays, and the screens only need to know that
 * a book is there (to leave room for the mini player), not how far in it is.
 */
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import type { BookDetail } from '../model/types';
import { useNavMode } from '@/shared/lib/screen';

export const MINI_PLAYER_HEIGHT = 64;
/** Wide screens: the mini player is a card in the bottom right corner, this far from the edges. */
const CORNER = 16;

export const PlayingBookContext = createContext<BookDetail | null>(null);
export const PlayingChapterContext = createContext<number>(-1);

export type PlayerActions = {
  play: (book: BookDetail, at?: number) => void;
  toggle: () => void;
  seek: (time: number) => void;
  skip: (seconds: number) => void;
  setRate: (rate: number) => void;
  setSleep: (minutes: number | 'chapter' | null) => void;
  close: () => void;
};

export const PlayerActionsContext = createContext<PlayerActions | null>(null);

/** The audiobook in the player (playing or paused), or null. Changes only when a book starts or is closed. */
export function usePlayingBook(): BookDetail | null {
  return useContext(PlayingBookContext);
}

/** The chapter index currently playing (-1 when none). Changes only on chapter boundaries, never every 500ms. */
export function usePlayingChapter(): number {
  return useContext(PlayingChapterContext);
}

/** Stable playback controls; never re-renders on 500ms position ticks. */
export function usePlayerActions(): PlayerActions {
  const v = useContext(PlayerActionsContext);
  if (!v) throw new Error('usePlayerActions outside PlayerProvider');
  return v;
}

/**
 * Room to add at the bottom of a page so its end can scroll out from under the mini player: wherever it runs
 * across the bottom (everywhere but beside the website's sidebar, where it sits in a corner).
 */
export function useMiniPlayerSpace(): number {
  const book = usePlayingBook();
  const mode = useNavMode();
  return book && mode !== 'sidebar' ? MINI_PLAYER_HEIGHT + 8 : 0;
}

// ---------------------------------------------------------------- the readers' bars

/** A reader's bars: whether they show, and how tall the bottom one is. */
export type ReaderBars = { shown: boolean; bottom: number };

const NO_BARS: ReaderBars = { shown: true, bottom: 0 };
let bars: ReaderBars = NO_BARS;
const listeners = new Set<() => void>();

function setBars(next: ReaderBars) {
  if (next.shown === bars.shown && next.bottom === bars.bottom) return;
  bars = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** A reader tells where its bars are: the mini player shows and hides with them, above the bottom one. */
export function useReportReaderBars(shown: boolean, bottom: number): void {
  useEffect(() => {
    setBars({ shown, bottom });
  }, [shown, bottom]);
  useEffect(() => () => setBars(NO_BARS), []);
}

export function useReaderBars(): ReaderBars {
  return useSyncExternalStore(
    subscribe,
    () => bars,
    () => bars,
  );
}

// ---------------------------------------------------------------- where the mini player goes

export type MiniPlace = { shown: false } | { shown: true; bottom: number };

/**
 * Where the mini player sits on the screen that is open (`segments` are the route's, from expo-router).
 * It is there on every screen while a book is loaded, except where it would repeat or cover what the
 * screen is for: the player itself, the sign-in page, a reader with its bars away, and a phone's Library
 * while its search bar is out (`searching`: the bar draws it in line above its field, so the keyboard
 * moves both).
 */
export function miniPlayerPlace(o: {
  segments: readonly string[];
  wide: boolean;
  tabBarSpace: number;
  insetBottom: number;
  bars: ReaderBars;
  searching?: boolean;
}): MiniPlace {
  const [first, second] = o.segments;
  const floor = o.wide ? CORNER : Math.max(o.insetBottom, 12) + 4;
  if (first === 'login') return { shown: false };
  if (first === 'book' && second === 'listen') return { shown: false };
  if (first === 'read' || (first === 'book' && second === 'read')) return o.bars.shown ? { shown: true, bottom: o.bars.bottom + 8 } : { shown: false };
  if (first === '(tabs)') {
    if (o.wide) return { shown: true, bottom: CORNER };
    return o.searching ? { shown: false } : { shown: true, bottom: o.tabBarSpace + 4 };
  }
  return { shown: true, bottom: floor };
}
