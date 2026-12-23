import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import type { OfflineIndex } from '../model/offline-types';
import { syncCommuteBuffer } from './ringBuffer';

const offlineMocks = vi.hoisted(() => ({
  index: {} as OfflineIndex,
  downloadChapter: vi.fn(async () => ({
    chapterId: 0,
    seriesId: 1,
    seriesTitle: 'S',
    label: 'Ch',
    number: 1,
    pages: 10,
    bytes: 500_000,
    at: Date.now(),
    version: '1',
    source: 'ring' as const,
    quality: 'compact' as const,
  })),
  removeChapter: vi.fn(async (id: number) => {
    delete offlineMocks.index[String(id)];
  }),
}));

vi.mock('./offline', () => ({
  offlineSupported: true,
  loadIndex: vi.fn(async () => ({ ...offlineMocks.index })),
  downloadChapter: offlineMocks.downloadChapter,
  removeChapter: offlineMocks.removeChapter,
}));

const mockClient = () =>
  ({
    continueReading: vi.fn(async () => [{ id: 1, title: 'Solo Saga', last_read_at: '2026-01-01T10:00:00Z' }]),
    series: vi.fn(async () => ({
      id: 1,
      title: 'Solo Saga',
      chapter_list: [
        { id: 10, number: 1, label: 'Ch 1', progress: { completed: true } },
        { id: 11, number: 2, label: 'Ch 2', progress: { completed: true } },
        { id: 12, number: 3, label: 'Ch 3', progress: { completed: true } },
        { id: 13, number: 4, label: 'Ch 4', progress: { completed: false } },
        { id: 14, number: 5, label: 'Ch 5', progress: null },
        { id: 15, number: 6, label: 'Ch 6', progress: null },
      ],
    })),
  }) as unknown as Client;

beforeEach(() => {
  offlineMocks.index = {};
  offlineMocks.downloadChapter.mockClear();
  offlineMocks.removeChapter.mockClear();
  vi.mocked(Network.getNetworkStateAsync).mockResolvedValue({
    type: Network.NetworkStateType.WIFI,
    isConnected: true,
    isInternetReachable: true,
  });
  vi.mocked(Battery.getBatteryStateAsync).mockResolvedValue(Battery.BatteryState.CHARGING);
  vi.mocked(Battery.getBatteryLevelAsync).mockResolvedValue(0.85);
  vi.mocked(Battery.isLowPowerModeEnabledAsync).mockResolvedValue(false);
});

describe('syncCommuteBuffer', () => {
  it('stages upcoming compact ring chapters on Wi-Fi and evicts N-2 completed ring chapters', async () => {
    offlineMocks.index = {
      '10': { chapterId: 10, seriesId: 1, seriesTitle: 'Solo Saga', label: 'Ch 1', number: 1, pages: 10, bytes: 1_000_000, at: 1, version: '1', source: 'ring' },
      '11': { chapterId: 11, seriesId: 1, seriesTitle: 'Solo Saga', label: 'Ch 2', number: 2, pages: 10, bytes: 1_000_000, at: 2, version: '1', source: 'pinned' },
    };
    const onIndexChanged = vi.fn();
    const res = await syncCommuteBuffer(mockClient(), { budgetMb: 100, wifiOnly: true, background: true, onIndexChanged });

    expect(res.evicted).toBe(1);
    expect(offlineMocks.removeChapter).toHaveBeenCalledWith(10);
    // Chapter 11 is pinned so it MUST NOT be evicted!
    expect(offlineMocks.removeChapter).not.toHaveBeenCalledWith(11);
    expect(res.staged).toBe(3); // chapters 13, 14, 15 (capped at MAX_CHAPTERS_PER_RUN=3)
    expect(offlineMocks.downloadChapter).toHaveBeenCalledWith(expect.anything(), 13, undefined, undefined, { quality: 'compact', source: 'ring' });
    expect(onIndexChanged).toHaveBeenCalledTimes(1);
  });

  it('never downloads on cellular when wifiOnly is true', async () => {
    vi.mocked(Network.getNetworkStateAsync).mockResolvedValue({
      type: Network.NetworkStateType.CELLULAR,
      isConnected: true,
      isInternetReachable: true,
    });
    const client = mockClient();
    const res = await syncCommuteBuffer(client, { budgetMb: 100, wifiOnly: true, background: false });
    expect(res).toEqual({ staged: 0, evicted: 0 });
    expect(client.continueReading).not.toHaveBeenCalled();
  });

  it('evicts all ring chapters immediately when budget is set to 0 MB even while offline', async () => {
    vi.mocked(Network.getNetworkStateAsync).mockResolvedValue({
      type: Network.NetworkStateType.NONE,
      isConnected: false,
      isInternetReachable: false,
    });
    offlineMocks.index = {
      '10': { chapterId: 10, seriesId: 1, seriesTitle: 'Solo Saga', label: 'Ch 1', number: 1, pages: 10, bytes: 1_000_000, at: 1, version: '1', source: 'ring' },
      '11': { chapterId: 11, seriesId: 1, seriesTitle: 'Solo Saga', label: 'Ch 2', number: 2, pages: 10, bytes: 1_000_000, at: 2, version: '1', source: 'pinned' },
    };
    const res = await syncCommuteBuffer(mockClient(), { budgetMb: 0, wifiOnly: true, background: false });
    expect(res).toEqual({ staged: 0, evicted: 1 });
    expect(offlineMocks.removeChapter).toHaveBeenCalledWith(10);
    expect(offlineMocks.removeChapter).not.toHaveBeenCalledWith(11);
  });
});
