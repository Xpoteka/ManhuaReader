// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { SessionContext, type SessionValue } from '@/shared/session/session';
import type { DownloadOptions } from './offline';
import { setPagesLoading } from './pagesLoading';
import { CommuteBufferWatcher } from './ringBuffer';

const offlineMocks = vi.hoisted(() => ({
  downloadChapter: vi.fn(async (_c: Client, _id: number, _onP?: unknown, _sig?: AbortSignal, _opts?: DownloadOptions) => ({
    chapterId: 13,
    seriesId: 1,
    seriesTitle: 'Solo Saga',
    label: 'Ch 4',
    number: 4,
    pages: 10,
    bytes: 500_000,
    at: Date.now(),
    version: '1',
    source: 'ring' as const,
    quality: 'compact' as const,
  })),
}));

vi.mock('./offline', () => ({
  offlineSupported: true,
  loadIndex: vi.fn(async () => ({})),
  downloadChapter: offlineMocks.downloadChapter,
  removeChapter: vi.fn(async () => {}),
}));

vi.mock('@/domains/settings/hooks/prefs', async (orig) => {
  const actual = await orig<typeof import('@/domains/settings/hooks/prefs')>();
  return {
    ...actual,
    usePrefs: () => ({
      prefs: { ...actual.DEFAULT_PREFS, autoSave: 'next' as const, autoSaveMb: 100, wifiOnlySync: true },
      loaded: true,
      update: () => {},
      setupFor: () => ({ mode: 'vertical' as const, direction: 'ltr' as const }),
      setSeriesMode: () => {},
      setSeriesDirection: () => {},
    }),
  };
});

const makeClient = () =>
  ({
    continueReading: vi.fn(async () => [{ id: 1, title: 'Solo Saga', last_read_at: '2026-01-01T10:00:00Z' }]),
    series: vi.fn(async () => ({
      id: 1,
      title: 'Solo Saga',
      chapter_list: [
        { id: 12, number: 3, label: 'Ch 3', progress: { completed: true } },
        { id: 13, number: 4, label: 'Ch 4', progress: null },
      ],
    })),
  }) as unknown as Client;

const makeSession = (client: Client) =>
  ({ status: 'signedIn', account: { server: 'http://nas', username: 'ann' }, client }) as unknown as SessionValue;

let now = 1_700_000_000_000;
let dateSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  now += 15 * 60_000;
  dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  offlineMocks.downloadChapter.mockClear();
  setPagesLoading(false);
  vi.mocked(Network.getNetworkStateAsync).mockResolvedValue({
    type: Network.NetworkStateType.WIFI,
    isConnected: true,
    isInternetReachable: true,
  });
  vi.mocked(Battery.getBatteryStateAsync).mockResolvedValue(Battery.BatteryState.CHARGING);
  vi.mocked(Battery.getBatteryLevelAsync).mockResolvedValue(0.85);
  vi.mocked(Battery.isLowPowerModeEnabledAsync).mockResolvedValue(false);
});

afterEach(() => {
  setPagesLoading(false);
  dateSpy.mockRestore();
});

describe('CommuteBufferWatcher', () => {
  it('skips starting foreground sync while pagesLoading is true and runs a deferred sync once reading settles', async () => {
    setPagesLoading(true);
    const client = makeClient();

    render(
      <SessionContext.Provider value={makeSession(client)}>
        <CommuteBufferWatcher />
      </SessionContext.Provider>,
    );

    await new Promise((r) => setTimeout(r, 30));
    expect(client.continueReading).not.toHaveBeenCalled();
    expect(offlineMocks.downloadChapter).not.toHaveBeenCalled();

    act(() => setPagesLoading(false));

    await waitFor(() => expect(offlineMocks.downloadChapter).toHaveBeenCalledTimes(1));
    expect(offlineMocks.downloadChapter).toHaveBeenCalledWith(
      client,
      13,
      undefined,
      expect.any(AbortSignal),
      expect.objectContaining({ quality: 'compact', source: 'ring', hold: expect.any(Function) }),
    );
  });

  it('defers an AppState active resume kick while pagesLoading is true and runs it once pages finish loading', async () => {
    let appListener: ((state: AppStateStatus) => void) | null = null;
    const appSpy = vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
      appListener = fn as (state: AppStateStatus) => void;
      return { remove: vi.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });

    const client = makeClient();
    render(
      <SessionContext.Provider value={makeSession(client)}>
        <CommuteBufferWatcher />
      </SessionContext.Provider>,
    );

    await waitFor(() => expect(offlineMocks.downloadChapter).toHaveBeenCalledTimes(1));
    offlineMocks.downloadChapter.mockClear();
    vi.mocked(client.continueReading).mockClear();

    // Advance past MIN_RUN_GAP_MS, resume app while reader is actively loading pages
    now += 15 * 60_000;
    act(() => setPagesLoading(true));
    act(() => appListener?.('active'));

    await new Promise((r) => setTimeout(r, 30));
    expect(client.continueReading).not.toHaveBeenCalled();
    expect(offlineMocks.downloadChapter).not.toHaveBeenCalled();

    act(() => setPagesLoading(false));
    await waitFor(() => expect(offlineMocks.downloadChapter).toHaveBeenCalledTimes(1));
    appSpy.mockRestore();
  });

  it('does not fire a deferred sync after unmount', async () => {
    setPagesLoading(true);
    const client = makeClient();

    const { unmount } = render(
      <SessionContext.Provider value={makeSession(client)}>
        <CommuteBufferWatcher />
      </SessionContext.Provider>,
    );

    await new Promise((r) => setTimeout(r, 20));
    unmount();
    act(() => setPagesLoading(false));

    await new Promise((r) => setTimeout(r, 30));
    expect(client.continueReading).not.toHaveBeenCalled();
    expect(offlineMocks.downloadChapter).not.toHaveBeenCalled();
  });
});
