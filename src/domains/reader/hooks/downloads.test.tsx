// @vitest-environment jsdom
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { DEFAULT_PREFS } from '@/domains/settings/hooks/prefs';
import { SessionContext, type SessionValue } from '@/shared/session/session';
import { NoSpaceError } from '../model/offline-types';
import { downloadChapter } from '../services/offline';
import { setPagesLoading } from '../services/pagesLoading';
import { DownloadsProvider, useDownloads, useDownloadsActions, useDownloadsIndex, useDownloadsStatus } from './downloads';

let emitProgress: ((done: number, total: number) => void) | null = null;
let finishDownload: (() => void) | null = null;

vi.mock('@/domains/settings/hooks/prefs', async (orig) => {
  const actual = await orig<typeof import('@/domains/settings/hooks/prefs')>();
  return { ...actual, usePrefs: () => ({ prefs: actual.DEFAULT_PREFS, loaded: true, update: () => {}, setupFor: () => ({ mode: 'vertical', direction: 'ltr' }), setSeriesMode: () => {}, setSeriesDirection: () => {} }) };
});

vi.mock('../services/offline', () => ({
  offlineSupported: true,
  loadIndex: vi.fn(async () => ({})),
  cleanUpOffline: vi.fn(async () => {}),
  warmOfflineCovers: vi.fn(async () => {}),
  removeChapter: vi.fn(async () => {}),
  promoteChapter: vi.fn(async () => null),
  downloadChapter: vi.fn(async (_c: Client, _id: number, onProgress?: (done: number, total: number) => void) => {
    emitProgress = onProgress ?? null;
    await new Promise<void>((resolve) => {
      finishDownload = resolve;
    });
    return { chapterId: 10, seriesId: 1, seriesTitle: 'S', label: 'Ch 1', number: 1, pages: 20, bytes: 1000, at: Date.now(), version: '1' };
  }),
}));

beforeEach(() => {
  emitProgress = null;
  finishDownload = null;
  vi.useFakeTimers();
});

describe('DownloadsProvider context isolation', () => {
  it('does not re-render actions, index, or status consumers during 4 Hz page progress ticks', async () => {
    const counts = { actions: 0, index: 0, status: 0, progress: 0 };
    let enqueueFn: ReturnType<typeof useDownloadsActions>['enqueue'] | null = null;

    function ActionsSpy() {
      counts.actions++;
      const a = useDownloadsActions();
      enqueueFn = a.enqueue;
      return null;
    }
    function IndexSpy() {
      counts.index++;
      useDownloadsIndex();
      return null;
    }
    function StatusSpy() {
      counts.status++;
      useDownloadsStatus();
      return null;
    }
    function ProgressSpy() {
      counts.progress++;
      useDownloads();
      return null;
    }

    render(
      <DownloadsProvider>
        <ActionsSpy />
        <IndexSpy />
        <StatusSpy />
        <ProgressSpy />
      </DownloadsProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const dummyClient = {} as Client;
    await act(async () => {
      enqueueFn!(dummyClient, [{ chapterId: 10, label: 'Ch 1', seriesTitle: 'S' }]);
      await Promise.resolve();
    });

    const beforeTicks = { ...counts };

    // Simulate 10 page progress ticks spaced 300ms apart (past the 250ms throttle)
    for (let i = 1; i <= 10; i++) {
      vi.advanceTimersByTime(300);
      await act(async () => {
        emitProgress?.(i, 20);
      });
    }

    expect(counts.progress).toBeGreaterThanOrEqual(beforeTicks.progress + 10);
    expect(counts.actions).toBe(beforeTicks.actions);
    expect(counts.index).toBe(beforeTicks.index);
    expect(counts.status).toBe(beforeTicks.status);

    await act(async () => {
      finishDownload?.();
      await Promise.resolve();
    });
    vi.useRealTimers();
    expect(DEFAULT_PREFS.starts.manhwa).toBe('vertical');
  });
});

describe('DownloadsProvider queue kept on the device', () => {
  const session = (server: string) =>
    ({ status: 'signedIn', account: { server, username: 'ann' }, client: { server } as unknown as Client }) as unknown as SessionValue;
  const wrap = (value: SessionValue, children: ReactNode) => (
    <SessionContext.Provider value={value}>
      <DownloadsProvider>{children}</DownloadsProvider>
    </SessionContext.Provider>
  );
  let view: ReturnType<typeof useDownloads> | null = null;
  function Spy() {
    view = useDownloads();
    return null;
  }

  beforeEach(async () => {
    vi.useRealTimers();
    view = null;
    await AsyncStorage.clear();
  });

  it('goes on with the queue the app was closed with, for the same server', async () => {
    const items = [
      { chapterId: 10, label: 'Ch 1', seriesTitle: 'S' },
      { chapterId: 11, label: 'Ch 2', seriesTitle: 'S' },
    ];
    await AsyncStorage.setItem('manhuareader.downloadQueue', JSON.stringify({ server: 'http://nas', items }));
    render(wrap(session('http://nas'), <Spy />));
    await waitFor(() => expect(view?.active?.chapterId).toBe(10));
    expect(view!.queue.map((x) => x.chapterId)).toEqual([10, 11]);
    expect(vi.mocked(downloadChapter).mock.calls[0][1]).toBe(10);
    finishDownload?.();
    await waitFor(() => expect(view?.active?.chapterId).toBe(11));
    const kept = JSON.parse((await AsyncStorage.getItem('manhuareader.downloadQueue'))!);
    expect(kept.items.map((x: { chapterId: number }) => x.chapterId)).toEqual([11]);
    finishDownload?.();
    await waitFor(() => expect(view?.queue).toEqual([]));
    await waitFor(async () => expect(await AsyncStorage.getItem('manhuareader.downloadQueue')).toBeNull());
  });

  it('while the reader waits for pages only what was asked for is saved, the rest after', async () => {
    setPagesLoading(true);
    const items = [
      { chapterId: 10, label: 'Ch 1', seriesTitle: 'S', auto: true },
      { chapterId: 11, label: 'Ch 2', seriesTitle: 'S' },
    ];
    await AsyncStorage.setItem('manhuareader.downloadQueue', JSON.stringify({ server: 'http://nas', items }));
    render(wrap(session('http://nas'), <Spy />));
    await waitFor(() => expect(view?.active?.chapterId).toBe(11));
    finishDownload?.();
    await waitFor(() => expect(view?.queue.map((x) => x.chapterId)).toEqual([10]));
    expect(view!.active).toBeNull();
    act(() => setPagesLoading(false));
    // looked at by the queue again: saving by itself is off in these settings, so it is let go
    await waitFor(() => expect(view?.queue).toEqual([]));
  });

  it('does not download another server’s queue', async () => {
    await AsyncStorage.setItem('manhuareader.downloadQueue', JSON.stringify({ server: 'http://old', items: [{ chapterId: 10, label: 'Ch 1', seriesTitle: 'S' }] }));
    render(wrap(session('http://nas'), <Spy />));
    await waitFor(async () => expect(await AsyncStorage.getItem('manhuareader.downloadQueue')).toBeNull());
    expect(view!.queue).toEqual([]);
    expect(downloadChapter).not.toHaveBeenCalled();
  });

  it('stops the whole queue when the device is full', async () => {
    vi.mocked(downloadChapter).mockImplementationOnce(async () => {
      throw new NoSpaceError();
    });
    render(wrap(session('http://nas'), <Spy />));
    await waitFor(() => expect(view).not.toBeNull());
    await act(async () => {
      view!.enqueue({} as Client, [
        { chapterId: 10, label: 'Ch 1', seriesTitle: 'S' },
        { chapterId: 11, label: 'Ch 2', seriesTitle: 'S' },
      ]);
    });
    await waitFor(() => expect(view?.error).toBe('Not enough space on this device'));
    await waitFor(() => expect(view?.queue).toEqual([]));
    expect(downloadChapter).toHaveBeenCalledTimes(1);
  });
});
