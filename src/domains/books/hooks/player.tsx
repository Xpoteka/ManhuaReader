/**
 * The audiobook player (1.6.0): one player for the whole app, so a book keeps playing while the reader
 * moves around (the MiniPlayer shows it). A book of several files plays them in a row on one clock: its
 * chapters, the place saved for each account and the progress bar all use seconds into the whole book.
 * Speed, skip length and the sleep timer are kept on this device; the place is kept on the server.
 */
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import type { BookDetail } from '../model/types';
import { chapterAt, fileStarts, locate } from '../model/books';
import { type PlayerActions, PlayerActionsContext, PlayingBookContext, PlayingChapterContext } from './playing';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { isCellular, lite } from '@/shared/lib/connection';
import { useSession } from '@/shared/session/session';

export { chapterAt, clock, fileStarts, lengthText, locate } from '../model/books';

export type SleepTimer = { until: number | null; chapterEnd: boolean };

type PlayerValue = {
  book: BookDetail | null;
  playing: boolean;
  loading: boolean;
  /** Seconds into the whole book. */
  position: number;
  /** The whole book's length (null until every file's length is known). */
  total: number | null;
  chapter: number;
  rate: number;
  sleep: SleepTimer;
  error: string | null;
  /** Starts a book (at the account's place, or `at` seconds); the same book again just plays. */
  play: (book: BookDetail, at?: number) => void;
  toggle: () => void;
  seek: (time: number) => void;
  skip: (seconds: number) => void;
  setRate: (rate: number) => void;
  setSleep: (minutes: number | 'chapter' | null) => void;
  /** Stops and forgets the book (its place is saved first). */
  close: () => void;
};

const PlayerContext = createContext<PlayerValue | null>(null);

const SAVE_EVERY_WIFI_MS = 15_000;
const SAVE_EVERY_CELLULAR_MS = 60_000;

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { client } = useSession();
  const { prefs, update } = usePrefs();
  const player = useAudioPlayer(null, { updateInterval: 500 });
  const status = useAudioPlayerStatus(player);
  const [book, setBook] = useState<BookDetail | null>(null);
  const [file, setFile] = useState(0);
  const [durations, setDurations] = useState<(number | null)[]>([]);
  const [sleep, setSleepState] = useState<SleepTimer>({ until: null, chapterEnd: false });
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  /** A seek waiting for the file to load: applied (and checked) on the next status updates. */
  const pending = useRef<{ offset: number; play: boolean; tries: number } | null>(null);
  const last = useRef<{ book: BookDetail | null; file: number; starts: number[]; total: number | null }>({ book: null, file: 0, starts: [], total: null });
  const lastSaved = useRef(0);
  const rate = prefs.audioRate || 1;

  const { starts, total } = useMemo(() => fileStarts(durations), [durations]);
  useEffect(() => {
    last.current = { book, file, starts, total };
  });
  const position = book ? (starts[file] ?? 0) + (status.currentTime || 0) : 0;
  const chapter = book ? chapterAt(book.chapters, position) : -1;

  const audioModeReady = useRef(false);
  const ensureAudioMode = useCallback(() => {
    if (Platform.OS === 'web' || audioModeReady.current) return;
    audioModeReady.current = true;
    void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {
      audioModeReady.current = false;
    });
  }, []);

  /** Saves the place on the server (fails soft: the next save catches up). */
  const save = useCallback(
    (opts: { completed?: boolean; keepalive?: boolean } = {}) => {
      const { book: b, file: f, starts: st, total: tot } = last.current;
      if (!b || !client) return;
      const t = (st[f] ?? 0) + (player.currentTime || 0);
      const length = tot ?? b.duration;
      const fraction = opts.completed ? 1 : length ? Math.min(1, Math.max(0, t / length)) : 0;
      lastSaved.current = Date.now();
      void client.saveBookProgress(b.id, { position: { time: Math.round(t * 10) / 10 }, fraction, completed: opts.completed }, opts.keepalive).catch(() => {});
    },
    [client, player],
  );

  const load = useCallback(
    (b: BookDetail, index: number, offset: number, play: boolean) => {
      if (!client) return;
      setFile(index);
      setFinished(false);
      setError(null);
      pending.current = { offset, play, tries: 0 };
      player.replace({ uri: client.bookFileUrl(b.id, index, false, lite()), name: b.title });
      if (offset > 0) void player.seekTo(offset).catch(() => {});
      if (play) player.play();
      player.setPlaybackRate(rate);
    },
    [client, player, rate],
  );

  const play = useCallback(
    (b: BookDetail, at?: number) => {
      ensureAudioMode();
      if (book && book.id === b.id) {
        if (at !== undefined) {
          const { file: f, offset } = locate(starts, at);
          if (f === file) void player.seekTo(offset);
          else load(b, f, offset, true);
        }
        player.play();
        return;
      }
      if (book) save();
      const ds = b.files.map((f) => f.duration);
      const st = fileStarts(ds).starts;
      const p = b.progress;
      const from = at ?? (p && !p.completed ? (p.position?.time ?? 0) : 0);
      const { file: f, offset } = locate(st, from);
      setBook(b);
      setDurations(ds);
      last.current = { book: b, file: f, starts: st, total: fileStarts(ds).total };
      load(b, f, offset, true);
      if (Platform.OS !== 'web' && client) {
        try {
          player.setActiveForLockScreen(
            true,
            {
              title: b.title,
              artist: b.authors.join(', ') || undefined,
              albumTitle: b.series ?? undefined,
              artworkUrl: b.cover ? client.imageUrl(b.cover) : undefined,
            },
            { showSeekBackward: true, showSeekForward: true },
          );
        } catch {
          // lock screen controls are a bonus
        }
      }
    },
    [book, client, ensureAudioMode, file, load, player, save, starts],
  );

  // the file loaded: apply the waiting seek (some players drop a seek made before), learn its length
  useEffect(() => {
    const p = pending.current;
    if (!book || !status.isLoaded || !(status.duration > 0)) return;
    if (file < durations.length && (durations[file] === null || durations[file] === undefined)) {
      // the player tells a file's length once it loaded: keep it for the book's clock
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDurations((ds) => ds.map((d, i) => (i === file && (d === null || d === undefined) ? status.duration : d)));
    }
    if (!p) return;
    if (Math.abs((status.currentTime || 0) - p.offset) > 1.5 && p.tries < 8) {
      p.tries++;
      void player.seekTo(p.offset).catch(() => {});
      if (p.play && !status.playing) player.play();
      return;
    }
    if (p.play && !status.playing && p.tries < 8) {
      p.tries++;
      player.play();
      return;
    }
    pending.current = null;
  }, [book, status.isLoaded, status.duration, status.currentTime, status.playing, status.error, durations, file, player]);

  // the end of a file: the next one, or the book is done
  const atEnd = status.didJustFinish || (status.isLoaded && status.duration > 0 && !status.playing && status.currentTime >= status.duration - 0.3);
  useEffect(() => {
    if (!atEnd || !book || pending.current || finished) return;
    if (file + 1 < book.files.length) {
      // the player says the file ended: go on with the next one
      // eslint-disable-next-line react-hooks/set-state-in-effect
      load(book, file + 1, 0, true);
    } else {
      setFinished(true);
      save({ completed: true });
    }
  }, [atEnd, book, file, finished, load, save]);

  // the place: every 15s on Wi-Fi, coalesced to 60s on cellular to avoid unnecessary radio tail wakes, plus immediate on pause/stop
  const wasPlaying = useRef(false);
  useEffect(() => {
    const every = isCellular() ? SAVE_EVERY_CELLULAR_MS : SAVE_EVERY_WIFI_MS;
    if (status.playing && Date.now() - lastSaved.current > every) save();
    if (wasPlaying.current && !status.playing && !atEnd) save();
    wasPlaying.current = status.playing;
  }, [status.playing, status.currentTime, save, atEnd]);

  // the web page closing: one last save that outlives it
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onHide = () => {
      if (last.current.book && wasPlaying.current) save({ keepalive: true });
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [save]);

  // the sleep timer
  useEffect(() => {
    if (!sleep.until && !sleep.chapterEnd) return;
    const t = setInterval(() => {
      const { book: b, file: f, starts: st } = last.current;
      if (sleep.until && Date.now() >= sleep.until) {
        player.pause();
        setSleepState({ until: null, chapterEnd: false });
      } else if (sleep.chapterEnd && b) {
        const now = (st[f] ?? 0) + (player.currentTime || 0);
        const i = chapterAt(b.chapters, now);
        const next = b.chapters[i + 1];
        const end = next ? next.start : null;
        if (end !== null && now >= end - 0.6) {
          player.pause();
          setSleepState({ until: null, chapterEnd: false });
        }
      }
    }, 500);
    return () => clearInterval(t);
  }, [sleep, player]);

  const seek = useCallback(
    (time: number) => {
      if (!book) return;
      const max = total ?? Infinity;
      const t = Math.max(0, Math.min(time, max - 0.5));
      const { file: f, offset } = locate(starts, t);
      if (f === file) void player.seekTo(offset);
      else load(book, f, offset, status.playing);
      setFinished(false);
      lastSaved.current = 0;
    },
    [book, total, starts, file, player, load, status.playing],
  );

  const liveActions = useRef<PlayerActions>({
    play: () => {},
    toggle: () => {},
    seek: () => {},
    skip: () => {},
    setRate: () => {},
    setSleep: () => {},
    close: () => {},
  });

  const toggle = useCallback(() => {
    if (!book) return;
    if (status.playing) player.pause();
    else {
      if (finished) {
        load(book, 0, 0, true);
        return;
      }
      player.play();
    }
  }, [book, status.playing, player, finished, load]);

  const skip = useCallback((s: number) => seek(position + s), [seek, position]);

  const setRate = useCallback(
    (r: number) => {
      player.setPlaybackRate(r);
      update({ audioRate: r });
    },
    [player, update],
  );

  const setSleep = useCallback(
    (m: number | 'chapter' | null) =>
      setSleepState(
        m === null
          ? { until: null, chapterEnd: false }
          : m === 'chapter'
            ? { until: null, chapterEnd: true }
            : { until: Date.now() + m * 60_000, chapterEnd: false },
      ),
    [],
  );

  const close = useCallback(() => {
    save();
    player.pause();
    try {
      player.replace(null);
    } catch {
      // unloading audio buffers is best-effort across platforms
    }
    if (Platform.OS !== 'web') {
      try {
        player.clearLockScreenControls();
      } catch {
        // nothing to clear
      }
    }
    setBook(null);
    setDurations([]);
    pending.current = null;
  }, [save, player]);

  useEffect(() => {
    liveActions.current = { play, toggle, seek, skip, setRate, setSleep, close };
  });

  const stableActions = useMemo<PlayerActions>(
    () => ({
      play: (b, at) => liveActions.current.play(b, at),
      toggle: () => liveActions.current.toggle(),
      seek: (t) => liveActions.current.seek(t),
      skip: (s) => liveActions.current.skip(s),
      setRate: (r) => liveActions.current.setRate(r),
      setSleep: (m) => liveActions.current.setSleep(m),
      close: () => liveActions.current.close(),
    }),
    [],
  );

  const value = useMemo<PlayerValue>(
    () => ({
      book,
      playing: status.playing,
      loading: !!book && (!status.isLoaded || status.isBuffering),
      position,
      total: total ?? book?.duration ?? null,
      chapter,
      rate,
      sleep,
      error: error ?? status.error ?? null,
      ...stableActions,
    }),
    [book, status.playing, status.isLoaded, status.isBuffering, position, total, chapter, rate, sleep, error, status.error, stableActions],
  );

  return (
    <PlayerActionsContext.Provider value={stableActions}>
      <PlayingBookContext.Provider value={book}>
        <PlayingChapterContext.Provider value={chapter}>
          <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
        </PlayingChapterContext.Provider>
      </PlayingBookContext.Provider>
    </PlayerActionsContext.Provider>
  );
}

export function usePlayer(): PlayerValue {
  const v = useContext(PlayerContext);
  if (!v) throw new Error('usePlayer outside PlayerProvider');
  return v;
}
