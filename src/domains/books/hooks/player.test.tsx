// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { memo, useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookDetail } from '../model/types';
import { PlayerProvider, usePlayer } from './player';
import { usePlayerActions, usePlayingBook, usePlayingChapter } from './playing';

const { mockClient, mockPrefs, mockPlayer, mockSetAudioMode, statusStore } = vi.hoisted(() => {
  let snap = { playing: false, isLoaded: true, isBuffering: false, currentTime: 0, duration: 300, didJustFinish: false, error: null as string | null };
  const listeners = new Set<() => void>();
  return {
    mockClient: {
      bookFileUrl: vi.fn((id: number, idx: number, _dl?: boolean, isLite?: boolean) => `http://nas/book/${id}/${idx}${isLite ? '?lite=1' : ''}`),
      imageUrl: (p: string) => `http://nas${p}`,
      saveBookProgress: vi.fn(async () => ({})),
    },
    mockPrefs: { prefs: { audioRate: 1 }, loaded: true, update: vi.fn(), setupFor: () => ({ mode: 'vertical', direction: 'ltr' }), setSeriesMode: () => {}, setSeriesDirection: () => {} },
    mockPlayer: {
      currentTime: 0,
      replace: vi.fn(),
      seekTo: vi.fn(async () => {}),
      play: vi.fn(),
      pause: vi.fn(),
      setPlaybackRate: vi.fn(),
      setActiveForLockScreen: vi.fn(),
      clearLockScreenControls: vi.fn(),
    },
    mockSetAudioMode: vi.fn(async () => {}),
    statusStore: {
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      get: () => snap,
      set: (patch: Partial<typeof snap>) => {
        snap = { ...snap, ...patch };
        for (const l of listeners) l();
      },
      reset: () => {
        snap = { playing: false, isLoaded: true, isBuffering: false, currentTime: 0, duration: 300, didJustFinish: false, error: null };
      },
    },
  };
});

vi.mock('expo-audio', () => ({
  setAudioModeAsync: mockSetAudioMode,
  useAudioPlayer: () => mockPlayer,
  useAudioPlayerStatus: () => useSyncExternalStore(statusStore.subscribe, statusStore.get, statusStore.get),
}));

vi.mock('@/shared/session/session', () => ({ useSession: () => ({ client: mockClient }) }));
vi.mock('@/domains/settings/hooks/prefs', () => ({ usePrefs: () => mockPrefs }));

const sampleBook: BookDetail = {
  id: 5,
  kind: 'audiobook',
  title: 'Audio Saga',
  subtitle: null,
  authors: ['Author'],
  narrators: ['Voice'],
  series: null,
  series_index: null,
  year: '2025',
  genres: [],
  adult: false,
  cover: null,
  duration: 300,
  pages: null,
  format: 'm4b',
  added_at: '2025-01-01',
  progress: null,
  in_library: true,
  description: null,
  publisher: null,
  published: null,
  language: null,
  isbn: null,
  asin: null,
  folder: null,
  files: [{ index: 0, name: 'a.m4b', format: 'm4b', size: 1000, duration: 300 }],
  chapters: [
    { title: 'Ch 1', start: 0, file: 0, offset: 0 },
    { title: 'Ch 2', start: 150, file: 0, offset: 150 },
  ],
  other_formats: [],
  series_books: [],
};

beforeEach(() => {
  statusStore.reset();
  mockPlayer.currentTime = 0;
  mockPlayer.replace.mockClear();
  mockClient.bookFileUrl.mockClear();
  mockClient.saveBookProgress.mockClear();
  mockSetAudioMode.mockClear();
});

describe('PlayerProvider context isolation and lazy audio mode', () => {
  it('defers setAudioModeAsync until play, keeps actions/book/chapter consumers free of 500ms tick re-renders, and unloads on close', () => {
    const counts = { actions: 0, book: 0, chapter: 0, full: 0 };
    let actionsRef: ReturnType<typeof usePlayerActions> | null = null;

    const ActionsSpy = memo(function ActionsSpy() {
      counts.actions++;
      actionsRef = usePlayerActions();
      return null;
    });
    const BookSpy = memo(function BookSpy() {
      counts.book++;
      usePlayingBook();
      return null;
    });
    const ChapterSpy = memo(function ChapterSpy() {
      counts.chapter++;
      usePlayingChapter();
      return null;
    });
    const FullSpy = memo(function FullSpy() {
      counts.full++;
      usePlayer();
      return null;
    });

    render(
      <PlayerProvider>
        <ActionsSpy />
        <BookSpy />
        <ChapterSpy />
        <FullSpy />
      </PlayerProvider>,
    );

    // Not called at app startup before any audiobook plays
    expect(mockSetAudioMode).not.toHaveBeenCalled();

    act(() => {
      actionsRef!.play(sampleBook);
    });
    expect(mockSetAudioMode).toHaveBeenCalledTimes(1);

    const beforeTicks = { ...counts };
    // Simulate 10 position ticks within Chapter 1 (0..10s)
    for (let sec = 1; sec <= 10; sec++) {
      mockPlayer.currentTime = sec;
      act(() => {
        statusStore.set({ playing: true, currentTime: sec });
      });
    }

    expect(counts.full).toBe(beforeTicks.full + 10);
    // Actions, Book, and Chapter spies did not re-render for same-chapter position ticks
    expect(counts.actions).toBe(beforeTicks.actions);
    expect(counts.book).toBe(beforeTicks.book);
    expect(counts.chapter).toBe(beforeTicks.chapter);

    // Crossing into Chapter 2 updates ONLY ChapterSpy and FullSpy
    mockPlayer.currentTime = 160;
    act(() => {
      statusStore.set({ playing: true, currentTime: 160 });
    });
    expect(counts.chapter).toBe(beforeTicks.chapter + 1);
    expect(counts.actions).toBe(beforeTicks.actions);
    expect(counts.book).toBe(beforeTicks.book);

    act(() => {
      actionsRef!.close();
    });
    expect(mockPlayer.replace).toHaveBeenLastCalledWith(null);
  });

  it('requests lite=1 Opus stream when Data Saver is enabled', async () => {
    const conn = await import('@/shared/lib/connection');
    conn.setPictureQuality('saver');
    let actionsRef: ReturnType<typeof usePlayerActions> | null = null;
    function Grab() {
      actionsRef = usePlayerActions();
      return null;
    }
    render(
      <PlayerProvider>
        <Grab />
      </PlayerProvider>,
    );
    act(() => {
      actionsRef!.play(sampleBook);
    });
    expect(mockClient.bookFileUrl).toHaveBeenCalledWith(5, 0, false, true);
    expect(mockPlayer.replace).toHaveBeenCalledWith({ uri: 'http://nas/book/5/0?lite=1', name: 'Audio Saga' });
    conn.setPictureQuality('auto');
  });
});
